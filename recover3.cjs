const fs = require('fs');
const path = 'C:/Users/USER/.gemini/antigravity-ide/brain/1d6015db-e856-45e9-9ab2-8d037d62d6f7/.system_generated/logs/transcript_full.jsonl';
const lines = fs.readFileSync(path, 'utf8').split('\n');
let count = 0;
for (let i = 0; i < lines.length; i++) {
  if (!lines[i]) continue;
  if (lines[i].includes('applyKinematicGroundReactionForces')) {
    try {
      const obj = JSON.parse(lines[i]);
      if (obj.type === 'PLANNER_RESPONSE') continue; // Skip my thoughts
      console.log('--- MATCH ' + count + ' ---');
      console.log('Type:', obj.type);
      console.log('Source:', obj.source);
      if (obj.content) {
        console.log('Content length:', obj.content.length);
        if (obj.content.length > 500) {
            fs.writeFileSync('C:/Users/USER/Downloads/Synthia-1/match_' + count + '.txt', obj.content);
        }
      }
      if (obj.tool_calls) {
        console.log('Tool calls length:', JSON.stringify(obj.tool_calls).length);
        fs.writeFileSync('C:/Users/USER/Downloads/Synthia-1/match_' + count + '_tool.txt', JSON.stringify(obj.tool_calls, null, 2));
      }
      count++;
    } catch(e) {}
  }
}
console.log('Total found:', count);
