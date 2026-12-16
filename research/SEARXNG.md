# local searxng (no docker)

docker desktop can't run on this pc (virtualization is off, so no wsl2). searxng runs natively in a python venv instead, which is enough for the uat overlay `research/uat/searxng.patch.yml`.

## setup

1. `git clone --depth 1 https://github.com/searxng/searxng.git` fails on windows: one template path has a colon in it. clone with `--no-checkout`, then `git sparse-checkout set --no-cone '/*' '!/utils/templates/'` and check out.
2. `python -m venv venv`, then `pip install -U pip setuptools wheel` and `pip install -r requirements.txt`. the editable install isn't needed; run from the checkout with `PYTHONPATH`.
3. `searx/valkeydb.py` imports the unix-only `pwd` module. a 6-line stand-in `pwd.py` (only `getpwuid`) on `PYTHONPATH` is enough, because the valkey cache stays off.
4. settings: `use_default_settings: true`, a random `server.secret_key`, `bind_address: 127.0.0.1`, `port: 8888`, `limiter: false`, `search.formats: [html, json]`.
5. run: `SEARXNG_SETTINGS_PATH=<settings.yml> PYTHONPATH="<shim>;<checkout>" venv/Scripts/python -m searx.webapp`.

## live check

on 2026-12-16 a json query returned 26 results (google cse and duckduckgo). evendeeper headless with `--patch research/uat/searxng.patch.yml` answered a watch reference question with one `web_research` call. it cited 3 distinct sources and gave a correct date vs no-date table, with no api key.
