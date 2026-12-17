# Pick the fixed-seed subsets of the public benchmarks and write their task ids to tasks.json.
# Usage: C:/ed-std/venv/Scripts/python research/benchmarks/std/pick_tasks.py [data_root=C:/ed-std/data]
# Datasets (fetched once into the data root): princeton-nlp/SWE-bench_Verified, ScaleAI/SWE-bench_Pro,
# livecodebench/code_generation_lite (test6.jsonl = release v6), bigcode/bigcodebench-hard v0.1.4,
# Aider-AI/polyglot-benchmark, laude-institute/terminal-bench-2, evalplus HumanEval+/MBPP+ (evalplus.data).
import json, os, random, sys
import pandas as pd

SEED = 2026
root = sys.argv[1] if len(sys.argv) > 1 else 'C:/ed-std/data'
pick = lambda xs, n, salt: sorted(random.Random(f'{SEED}-{salt}').sample(sorted(xs), n))
out = {'seed': SEED}

v = pd.read_parquet(f'{root}/hf/SWE-bench_Verified/data/test-00000-of-00001.parquet')
# the >4 hour band (3 tasks) cannot finish inside a trial timeout
out['swe-verified'] = pick(v[v.difficulty != '>4 hours'].instance_id, 20, 'swev')
p = pd.read_parquet(f'{root}/hf/SWE-bench_Pro/data/default/test-00000-of-00001.parquet')
out['swe-pro'] = pick(p.instance_id, 10, 'swep')

tb = [d for d in os.listdir(f'{root}/tb2') if os.path.isfile(f'{root}/tb2/{d}/task.toml')]
out['terminal-bench'] = pick(tb, 20, 'tb2')

out['polyglot'] = {lang: pick(os.listdir(f'{root}/polyglot/{lang}/exercises/practice'), 5, f'poly-{lang}')
                   for lang in ['cpp', 'go', 'java', 'javascript', 'python', 'rust']}

lcb = [json.loads(l) for l in open(f'{root}/hf/code_generation_lite/test6.jsonl', encoding='utf8')]
# release v6 is the newest LCB release; take its last three months (2025-02..04) as the least likely to be in training data
out['livecodebench'] = pick([r['question_id'] for r in lcb if r['contest_date'] >= '2025-02-01'], 20, 'lcb')

b = pd.read_parquet(f'{root}/hf/bigcodebench-hard/data/v0.1.4-00000-of-00001.parquet')
out['bigcodebench-hard'] = pick(b.task_id, 20, 'bcb')

from evalplus.data import get_human_eval_plus, get_mbpp_plus
out['humaneval-plus'] = pick(get_human_eval_plus(), 20, 'he')
out['mbpp-plus'] = pick(get_mbpp_plus(), 20, 'mbpp')

dst = os.path.join(os.path.dirname(__file__), 'tasks.json')
if os.path.exists(dst):  # replacements for tasks found broken (oracle fails today) are recorded by hand in tasks.json
    out = {**out, **{k: v for k, v in json.load(open(dst)).items() if k in ('replaced',)}}
    for bench, swaps in out.get('replaced', {}).items():
        out[bench] = sorted(swaps.get(t, t) for t in out[bench])
json.dump(out, open(dst, 'w'), indent=1)
print({k: len(v) if not isinstance(v, int) else v for k, v in out.items()})

# What the agent may see (statement, starter code, image), keyed by bench then task id; hidden tests stay out.
he, mb = get_human_eval_plus(), get_mbpp_plus()
lcb_by = {r['question_id']: r for r in lcb}
vi, pi, bi = v.set_index('instance_id'), p.set_index('instance_id'), b.set_index('task_id')
public = {
    'humaneval-plus': {t: {'prompt': he[t]['prompt'], 'entry': he[t]['entry_point']} for t in out['humaneval-plus']},
    'mbpp-plus': {t: {'prompt': mb[t]['prompt'], 'entry': mb[t]['entry_point']} for t in out['mbpp-plus']},
    'livecodebench': {t: {k: lcb_by[t][k] for k in ('question_title', 'question_content', 'platform', 'starter_code', 'difficulty', 'contest_date')} for t in out['livecodebench']},
    'bigcodebench-hard': {t: {'instruct': bi.loc[t].instruct_prompt, 'entry': bi.loc[t].entry_point} for t in out['bigcodebench-hard']},
    'swe-verified': {t: {'problem': vi.loc[t].problem_statement, 'base': vi.loc[t].base_commit, 'repo': vi.loc[t].repo,
                         'image': 'swebench/sweb.eval.x86_64.' + t.lower().replace('__', '_1776_') + ':latest'} for t in out['swe-verified']},
    'swe-pro': {t: {'problem': open(f'{root}/swepro-repo/v2/tasks/{t}/instruction.md', encoding='utf8').read(), 'base': pi.loc[t].base_commit,
                    'repo': pi.loc[t].repo, 'image': f'ghcr.io/scaleapi/swe-bench_pro-v2:{t}'} for t in out['swe-pro']},
}
json.dump(public, open(os.path.join(os.path.dirname(root.rstrip('/')), 'cases.json'), 'w'))
