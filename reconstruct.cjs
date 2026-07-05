const fs = require('fs');
const path = 'C:/Users/USER/.gemini/antigravity-ide/brain/1d6015db-e856-45e9-9ab2-8d037d62d6f7/.system_generated/logs/transcript_full.jsonl';
const lines = fs.readFileSync(path, 'utf8').split('\n');
let edits = [];

for (let i = 0; i < lines.length; i++) {
  if (!lines[i]) continue;
  try {
    const obj = JSON.parse(lines[i]);
    if (obj.tool_calls) {
      for (const call of obj.tool_calls) {
        if (call.name === 'default_api:multi_replace_file_content' || call.name === 'default_api:replace_file_content') {
          if (call.args && call.args.TargetFile && call.args.TargetFile.endsWith('HumanoidPhysicsBinder.ts')) {
            edits.push(call.args);
          }
        }
      }
    }
  } catch(e) {}
}

let fileContent = fs.readFileSync('C:/Users/USER/Downloads/Synthia-1/src/world/engine/HumanoidPhysicsBinder.ts', 'utf8');
// Normalize newlines
fileContent = fileContent.replace(/\r\n/g, '\n');

let successCount = 0;
let failCount = 0;

for (const edit of edits) {
  let chunks = edit.ReplacementChunks || [edit];
  for (const chunk of chunks) {
    let target = chunk.TargetContent.replace(/\r\n/g, '\n');
    let replacement = chunk.ReplacementContent.replace(/\r\n/g, '\n');
    
    if (fileContent.includes(target)) {
      fileContent = fileContent.replace(target, replacement);
      successCount++;
    } else {
      failCount++;
    }
  }
}

fs.writeFileSync('C:/Users/USER/Downloads/Synthia-1/src/world/engine/HumanoidPhysicsBinder.ts.recovered', fileContent);
console.log('Success: ' + successCount + ', Failed: ' + failCount);
