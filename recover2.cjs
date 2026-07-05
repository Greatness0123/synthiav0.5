const fs = require('fs');
const path = 'C:/Users/USER/.gemini/antigravity-ide/brain/1d6015db-e856-45e9-9ab2-8d037d62d6f7/.system_generated/logs/transcript_full.jsonl';
const lines = fs.readFileSync(path, 'utf8').split('\n');
let found = false;
for (let i = lines.length - 1; i >= 0; i--) {
  if (!lines[i]) continue;
  if (lines[i].includes('applyKinematicGroundReactionForces')) {
    console.log('--- FOUND MATCH ---');
    console.log(lines[i].substring(0, 1500)); // Print just enough to see what it is
    found = true;
    break;
  }
}
if (!found) console.log('Not found');
