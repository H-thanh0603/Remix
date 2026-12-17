#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const services = [
  { name: 'api-gateway', cmd: 'pnpm', args: ['--filter', '@verseloom/api-gateway', 'dev'], cwd: root },
  { name: 'multiplayer', cmd: 'pnpm', args: ['--filter', '@verseloom/multiplayer-server', 'dev'], cwd: root },
  { name: 'web-client', cmd: 'pnpm', args: ['--filter', '@verseloom/web-client', 'dev'], cwd: root },
  {
    name: 'asset-worker',
    cmd: 'uv',
    args: ['run', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '4003'],
    cwd: path.join(root, 'services', 'asset-worker'),
  },
];

const children = [];

for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: svc.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${svc.name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${svc.name}] ${d}`));
  child.on('exit', (code) => {
    console.log(`[${svc.name}] exited with code ${code}`);
  });
  children.push(child);
}

function shutdown() {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
