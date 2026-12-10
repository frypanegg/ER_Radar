import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
const script=resolve('scripts/push-daily-update.sh');
test('publication conflict restores valid local JSON and leaves the remote untouched',()=>{
 const root=mkdtempSync(join(tmpdir(),'er-publish-'));
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,stdio:'pipe'}).toString().trim();
 try {
  git(root,'init','--bare','remote.git');
  const remote=join(root,'remote.git');
  for(const name of ['first','second']) {
   git(root,'clone',remote,name);const cwd=join(root,name);
   git(cwd,'config','user.email','test@example.com');git(cwd,'config','user.name','Test');
   if(name==='first') {git(cwd,'checkout','-b','main');writeFileSync(join(cwd,'data.json'),'{"value":0}\n');git(cwd,'add','.');git(cwd,'commit','-m','base');git(cwd,'push','origin','main');git(root,'--git-dir='+remote,'symbolic-ref','HEAD','refs/heads/main');}
  }
  const a=join(root,'first'),b=join(root,'second');
  for(const [cwd,value] of [[a,1],[b,2]]) {writeFileSync(join(cwd,'data.json'),JSON.stringify({value})+'\n');git(cwd,'add','.');git(cwd,'commit','-m','update');}
  git(a,'push','origin','main');const expected=git(a,'rev-parse','HEAD');
  const result=spawnSync('bash',[script],{cwd:b,encoding:'utf8'});
  assert.equal(result.status,1);assert.equal(JSON.parse(readFileSync(join(b,'data.json'))).value,2);
  assert.equal(git(b,'status','--porcelain'),'');assert.equal(git(b,'rev-parse','--abbrev-ref','HEAD'),'main');
  assert.equal(git(root,'--git-dir='+remote,'rev-parse','main'),expected);
 }finally{rmSync(root,{recursive:true,force:true});}
});
