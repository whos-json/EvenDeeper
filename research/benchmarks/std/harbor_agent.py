"""Harbor agent adapter for the host harnesses (Terminal-Bench 2 via harbor).

Harbor builds and starts the task container, then calls run(). The harness itself runs on the Windows host through
research/uat/run.mjs (same launch code, homes, RAM gate and infra retries as every other bench), on its `std-tb-harbor`
case, which tells the agent to work inside the container with `docker exec`. Harbor's own verifier scores the trial.

    PYTHONPATH=research/benchmarks/std harbor run -p <tb2> -i <task> -a harbor_agent:HostHarness --ak condition=evendeeper

One adapter class serves all four conditions (evendeeper, dsh-app, claude-code, codex); the condition picks the harness.
"""
from __future__ import annotations

import asyncio
import os
import subprocess
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

REPO = Path(__file__).resolve().parents[3]


class HostHarness(BaseAgent):
    def __init__(self, *args, condition: str = 'evendeeper', timeout_sec: int | str = 1800, **kwargs):
        super().__init__(*args, **kwargs)
        self._condition = condition
        self._timeout_sec = int(timeout_sec)

    @staticmethod
    def name() -> str:
        return 'ed-host-harness'

    def version(self) -> str:
        return '1.0.0'

    async def setup(self, environment: BaseEnvironment) -> None:
        pass

    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        from harbor.environments.docker.docker import _sanitize_docker_compose_project_name
        project = _sanitize_docker_compose_project_name(environment.session_id)
        cid = subprocess.check_output(['docker', 'ps', '-q', '--filter', f'label=com.docker.compose.project={project}',
                                       '--filter', 'label=com.docker.compose.service=main'], text=True).split()[0]
        workdir = (await environment.exec('pwd')).stdout.strip() or '/'
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        (self.logs_dir / 'instruction.md').write_text(instruction, encoding='utf8')
        env = {**os.environ, 'STD_TB_CONTAINER': cid, 'STD_TB_WORKDIR': workdir, 'STD_TB_INSTRUCTION': str(self.logs_dir / 'instruction.md')}
        # a minute under harbor's own agent deadline, so run.mjs ends the harness and records the trial first
        proc = await asyncio.create_subprocess_exec(
            'node', str(REPO / 'research' / 'uat' / 'run.mjs'), '--condition', self._condition, '--only', 'std-tb-harbor', '--jobs', '1',
            '--timeout', str(max(60, self._timeout_sec - 60) * 1000), '--out', str(self.logs_dir / 'uat.json'),
            cwd=str(REPO), env=env, stdout=open(self.logs_dir / 'run.log', 'wb'), stderr=subprocess.STDOUT)
        try:
            await proc.wait()
        except asyncio.CancelledError:
            subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], capture_output=True)
            raise
