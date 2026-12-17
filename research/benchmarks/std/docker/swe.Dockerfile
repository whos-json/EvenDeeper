# ed-std-swe: the official SWE-bench harness (swebench 4.1.0; 5.x expects a prebuilt-image field the Verified dataset lacks).
# It imports the Unix-only `resource` module, so it runs here and drives Docker Desktop through the mounted socket.
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir swebench==4.1.0
