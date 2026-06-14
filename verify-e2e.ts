import WebSocket from 'ws';

async function testConnection() {
  console.log('Testing WebSocket connection to coordinator...');
  const ws = new WebSocket('ws://localhost:3001/ws');

  ws.on('open', () => {
    console.log('Connected to coordinator');

    // Simulate world_state from frontend
    const worldState = {
      agentId: 'agent_a',
      heartbeat: 1,
      lightState: 'day',
      goal: 'Explore',
      objects: [],
      joints: { head: 0 },
      audio: { pcm: '' },
      frame: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    };

    // Set inference endpoint to local mock server FIRST
    console.log('Setting inference endpoint...');
    ws.send(JSON.stringify({ type: 'set_endpoint', data: { url: 'http://localhost:8000/infer', agentId: 'agent_a' } }));

    // Give it a moment to process the endpoint update
    setTimeout(() => {
      console.log('Sending world_state...');
      ws.send(JSON.stringify({ type: 'world_state', data: worldState }));
    }, 1000);
  });

  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    console.log('Received from coordinator:', msg.type);

    if (msg.type === 'action') {
      console.log('SUCCESS: Received action from coordinator');
      console.log('Action data:', JSON.stringify(msg.data));
      process.exit(0);
    }
    if (msg.type === 'thought_token') {
       console.log('Received thought token:', msg.data.token);
    }
    if (msg.type === 'error') {
       console.error('Coordinator reported error:', msg.data);
    }
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err);
    process.exit(1);
  });

  setTimeout(() => {
    console.error('Timed out waiting for action');
    process.exit(1);
  }, 40000);
}

testConnection();
