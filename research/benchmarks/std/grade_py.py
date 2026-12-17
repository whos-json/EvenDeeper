# Hidden grader for the single-file Python benchmarks, run inside the ed-std-py container (never in the agent's workspace).
# Usage: python grade_py.py <humaneval-plus|mbpp-plus|livecodebench> <task_id> <solution.py>   -> one JSON line {pass, notes}
# EvalPlus: the official check_correctness on base + plus inputs against the canonical solution's cached outputs.
# LiveCodeBench: lcb_runner's own run_test over public + private tests (6 s per test, as LCB scores).
import json, sys

bench, task_id, path = sys.argv[1:4]
code = open(path, encoding='utf8', errors='replace').read()

if bench in ('humaneval-plus', 'mbpp-plus'):
    from evalplus.data import get_human_eval_plus, get_human_eval_plus_hash, get_mbpp_plus, get_mbpp_plus_hash
    from evalplus.eval._special_oracle import MBPP_OUTPUT_NOT_NONE_TASKS
    from evalplus.evaluate import check_correctness, get_groundtruth
    he = bench == 'humaneval-plus'
    problems = get_human_eval_plus() if he else get_mbpp_plus()
    expected = get_groundtruth(problems, get_human_eval_plus_hash() if he else get_mbpp_plus_hash(), [] if he else MBPP_OUTPUT_NOT_NONE_TASKS)
    r = check_correctness('humaneval' if he else 'mbpp', 0, problems[task_id], code, expected[task_id])
    base, plus = r['base'][0], r['plus'][0]
    print(json.dumps({'pass': base == 'pass' and plus == 'pass', 'notes': [f'base {base}, plus {plus}']}))
elif bench == 'livecodebench':
    sys.path.insert(0, '/lcb')
    from lcb_runner.benchmarks.code_generation import CodeGenerationProblem
    from lcb_runner.evaluation.compute_code_generation_metrics import check_correctness
    row = next(json.loads(l) for l in open('/data/hf/code_generation_lite/test6.jsonl', encoding='utf8') if json.loads(l)['question_id'] == task_id)
    sample = CodeGenerationProblem(**row).get_evaluation_sample()
    result, meta = check_correctness(sample, code, timeout=6, debug=False)
    ok = sum(1 for x in result if x is True)
    print(json.dumps({'pass': len(result) > 0 and ok == len(result), 'notes': [f'{ok}/{len(result)} tests', str(meta.get('error_message', ''))[:200] if isinstance(meta, dict) else '']}))
else:
    sys.exit(f'unknown bench {bench}')
