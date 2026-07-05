const fs = require('fs');
const path = 'C:/Users/USER/.gemini/antigravity-ide/brain/1d6015db-e856-45e9-9ab2-8d037d62d6f7/.system_generated/logs/transcript_full.jsonl';
const lines = fs.readFileSync(path, 'utf8').split('\n');
let lastContent = '';
for (let i = lines.length - 1; i >= 0; i--) {
  if (!lines[i]) continue;
  try {
    const obj = JSON.parse(lines[i]);
    if (obj.tool_calls) {
      for (const call of obj.tool_calls) {
        if (call.name === 'default_api:write_to_file' && call.args && call.args.TargetFile && call.args.TargetFile.endsWith('HumanoidPhysicsBinder.ts')) {
          console.log('Found write_to_file');
          lastContent = call.args.CodeContent;
          break;
        }
      }
    }
    if (lastContent) break;
  } catch(e) {}
}
if (lastContent) {
  fs.writeFileSync('C:/Users/USER/Downloads/Synthia-1/src/world/engine/HumanoidPhysicsBinder.ts', lastContent);
  console.log('Recovered file!');
} else {
  console.log('Could not find full write of the file.');
}
