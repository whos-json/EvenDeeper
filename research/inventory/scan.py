"""Classify every physical UTF-8 line in the checkout. No file contents leave the machine."""
from collections import Counter
from pathlib import Path
import csv, hashlib, re, subprocess
root=Path(__file__).resolve().parents[2]
out=Path(__file__).with_name('coverage.csv')
paths=subprocess.check_output(['git','ls-files','-z','--cached','--others','--exclude-standard'],cwd=root).decode().split('\0')
terms={'requests':r'cache[_A-Z]|prompt|prefixDigest|tokenUsage|systemUpdate','tools':r'tool[_A-Z]|workflow|subagent|todo_write','checks':r'assert|expect\(|verif|preview|browser','branding':r'deepseek|深度求索'}
patterns={key:re.compile(value,re.I) for key,value in terms.items()}
total=Counter()
with out.open('w',newline='',encoding='utf8') as file:
 w=csv.writer(file,lineterminator='\n')
 w.writerow(['path','kind','sha256','lines','blank',*terms])
 for name in sorted(set(paths)-{''}):
  p=root/name
  if p==out: continue
  if p.is_symlink() or not p.is_file():
   w.writerow([name,'link-or-missing']);total['skipped']+=1;continue
  data=p.read_bytes()
  digest=hashlib.sha256(data).hexdigest()
  try: text=data.decode('utf8')
  except UnicodeDecodeError: text=None
  if text is None or '\0' in text:
   w.writerow([name,'binary-or-nonutf8',digest]);total['binary']+=1;continue
  lines=text.split('\n')
  if lines[-1]=='':lines.pop()
  total['files']+=1;total['lines']+=len(lines)
  w.writerow([name,'text',digest,len(lines),sum(not line.strip() for line in lines),*[sum(bool(regex.search(line)) for line in lines) for regex in patterns.values()]])
print(total)
