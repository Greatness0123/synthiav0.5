/**
 * Fastify server + WebSocket for communication with the frontend.
 */

import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { AgentLoop } from './agentLoop';
import { injectionQueue } from './injectionQueue';
import { setupSupabasePing } from './supabasePing';
import { DatasetExporter } from './datasetExporter';
import dotenv from 'dotenv';

dotenv.config();

const fastify = Fastify({ logger: true });
fastify.register(fastifyWebsocket);

const agents = new Map<string, AgentLoop>();

// Default Supabase config (should be updated via WebSocket)
let supabaseUrl = process.env.SUPABASE_URL || '';
let supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
let kaggleEndpoint = process.env.KAGGLE_ENDPOINT_URL || '';

if (supabaseUrl && supabaseKey) {
  setupSupabasePing(supabaseUrl, supabaseKey);
}

fastify.register(async (fastify) => {
  fastify.get('/ws', { websocket: true }, (connection: any, req: any) => {
    const socket = connection.socket || connection;
    socket.on('message', async (message: Buffer) => {
      try {
        const { type, data } = JSON.parse(message.toString());
        const { agentId } = data || {};

        if (!agentId && type !== 'set_supabase') return;

        let agent = agents.get(agentId);

        switch (type) {
          case 'world_state':
            if (!agent) {
              agent = new AgentLoop({
                agentId,
                cycleMs: 2000,
                sendToFrontend: (msg) => socket.send(JSON.stringify(msg)),
                supabaseUrl,
                supabaseKey
              });
              if (kaggleEndpoint) agent.setEndpoint(kaggleEndpoint);
              agent.start();
              agents.set(agentId, agent);
            }
            if (agent) agent.updateWorldState(data);
            break;

          case 'inject_thought':
            const queue = injectionQueue.enqueue(data.text, agentId);
            socket.send(JSON.stringify({ type: 'injection_queue_update', data: { queue, agentId } }));
            break;

          case 'outcome':
            if (agent) agent.handleOutcome(data);
            break;

          case 'set_endpoint':
            if (agent) agent.setEndpoint(data.url);
            break;

          case 'set_supabase':
            supabaseUrl = data.url;
            supabaseKey = data.key;
            setupSupabasePing(supabaseUrl, supabaseKey);
            break;

          case 'set_directive':
            if (agent) agent.setDirective(data.mode, data.goal);
            break;

          case 'export_request':
            if (supabaseUrl && supabaseKey) {
              const exporter = new DatasetExporter(supabaseUrl, supabaseKey);
              exporter.export(data, (percent, rows) => {
                socket.send(JSON.stringify({ type: 'export_progress', data: { percent, rows } }));
              }).then((result) => {
                socket.send(JSON.stringify({ type: 'export_complete', data: { ...result, agentId } }));
              }).catch((err) => {
                socket.send(JSON.stringify({ type: 'error', data: { code: 'EXPORT_FAILED', message: err.message } }));
              });
            }
            break;

          default:
            console.warn('Unknown message type:', type);
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    socket.on('close', () => {
      console.log('Client disconnected');
    });
  });
});

const start = async () => {
  try {
    await fastify.listen({ port: 3001, host: '0.0.0.0' });
    console.log('Coordinator server running at http://localhost:3001');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
