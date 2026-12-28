import {mkdir,writeFile} from 'node:fs/promises';

export async function writeReport(report) {
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/scaling.json',JSON.stringify(report,null,2)+'\n');
}
