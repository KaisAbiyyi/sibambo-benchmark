import { expect, test } from 'bun:test';
import { bindingIssues, blankBinding, csv } from '../src/lib/fiveway/model';
test('source, file and Standard parent binding fail closed',()=>{const b={...blankBinding(),sha256:'a'.repeat(64),sourceSha256:'b'.repeat(64),parentSha256:'c'.repeat(64),producer:'producer',version:'1',options:'{}'};expect(bindingIssues('glb-meshopt','a'.repeat(64),b,'b'.repeat(64),'c'.repeat(64))).toEqual([]);expect(bindingIssues('glb-draco','d'.repeat(64),b,'e'.repeat(64),'f'.repeat(64))).toHaveLength(3);});
test('missing producer and malformed options are explicit',()=>{expect(bindingIssues('bomc-exact','',blankBinding(),'','')).toContain('Options must be a JSON object');});
test('CSV retains failures and protects formulas',()=>{const result=csv([{family:'=BAD()',status:'FAIL',reason:'bad lineage',firstMeaningfulFrameMs:null}] as any);expect(result).toContain("'=BAD()");expect(result).toContain('FAIL');expect(result).not.toContain('undefined');});
