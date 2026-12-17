# ed-std-py: EvalPlus + LiveCodeBench graders. lcb_runner and the datasets are mounted at grade time (/lcb, /data).
FROM python:3.11-slim
RUN pip install --no-cache-dir evalplus==0.3.1 numpy
