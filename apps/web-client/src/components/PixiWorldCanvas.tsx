'use client';

import React, { useEffect, useRef } from 'react';
import type { VerseWorldDSL } from '@verseloom/verse-dsl';
import type { WorldSnapshot } from '@/lib/api';

export interface RemotePeer {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

interface PixiWorldCanvasProps {
  world: VerseWorldDSL;
  snapshot: WorldSnapshot;
  selectedNpcId: string | null;
  remotePeers: RemotePeer[];
  onSelectNpc: (npcId: string) => void;
  onInteractTarget: (targetId: string) => void;
  onMoveStep: (dx: number, dy: number) => void;
}

function hexToNum(hex: string, fallback = 0x38bdf8): number {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * Tier 1 Zero-Friction Runtime: Hardware-accelerated PixiJS v8 2D Top-Down Renderer.
 * Renders VerseDSL map grid, lighting, doors, props, items, NPCs, local player & multiplayer peers at 60 FPS.
 */
export function PixiWorldCanvas({
  world,
  snapshot,
  selectedNpcId,
  remotePeers,
  onSelectNpc,
  onInteractTarget,
  onMoveStep,
}: PixiWorldCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ world, snapshot, selectedNpcId, remotePeers });
  const callbacksRef = useRef({ onSelectNpc, onInteractTarget, onMoveStep });

  stateRef.current = { world, snapshot, selectedNpcId, remotePeers };
  callbacksRef.current = { onSelectNpc, onInteractTarget, onMoveStep };

  useEffect(() => {
    let destroyed = false;
    let cleanupApp: (() => void) | null = null;

    async function bootPixi() {
      const PIXI = await import('pixi.js');
      if (destroyed || !hostRef.current) return;

      const tile = 44;
      const width = world.world.map.width * tile;
      const height = world.world.map.height * tile;

      const app = new PIXI.Application();
      await app.init({
        width,
        height,
        backgroundColor: hexToNum(world.world.map.ambientColor, 0x0b0f1c),
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });

      if (destroyed || !hostRef.current) {
        app.destroy(true);
        return;
      }

      hostRef.current.innerHTML = '';
      app.canvas.style.width = '100%';
      app.canvas.style.height = 'auto';
      app.canvas.style.display = 'block';
      app.canvas.style.cursor = 'pointer';
      hostRef.current.appendChild(app.canvas);

      // Static tilemap layer
      const mapLayer = new PIXI.Container();
      const dynamicLayer = new PIXI.Container();
      const fxLayer = new PIXI.Container();
      app.stage.addChild(mapLayer, dynamicLayer, fxLayer);

      const floorCol = hexToNum(world.world.map.floorColor, 0x1f2937);
      const wallCol = hexToNum(world.world.map.wallColor, 0x0f172a);
      const accentCol = hexToNum(world.world.map.accentColor, 0x38bdf8);

      const mapGfx = new PIXI.Graphics();
      const grid = world.world.map.grid;
      for (let y = 0; y < grid.length; y++) {
        for (let x = 0; x < grid[y].length; x++) {
          const ch = grid[y][x];
          const px = x * tile;
          const py = y * tile;
          if (ch === '#') {
            mapGfx.rect(px, py, tile, tile).fill(wallCol);
            mapGfx.rect(px + 2, py + 2, tile - 4, tile - 10).fill({ color: accentCol, alpha: 0.08 });
            mapGfx.rect(px, py, tile, tile).stroke({ color: 0xffffff, alpha: 0.05, width: 1 });
          } else if (ch === ',') {
            mapGfx.rect(px, py, tile, tile).fill(floorCol);
            mapGfx.rect(px + 3, py + 3, tile - 6, tile - 6).fill({ color: accentCol, alpha: 0.14 });
            mapGfx.rect(px, py, tile, tile).stroke({ color: accentCol, alpha: 0.12, width: 1 });
          } else {
            mapGfx.rect(px, py, tile, tile).fill(floorCol);
            mapGfx.rect(px, py, tile, tile).stroke({ color: 0xffffff, alpha: 0.04, width: 1 });
          }
        }
      }
      mapLayer.addChild(mapGfx);

      // Atmospheric ambient particles (rain / neon sparks / starlight)
      const particles = Array.from({ length: 28 }, (_, i) => ({
        x: ((i * 73) % width),
        y: ((i * 47) % height),
        vy: 0.4 + (i % 5) * 0.22,
        r: 1.3 + (i % 3) * 0.6,
      }));
      const particleGfx = new PIXI.Graphics();
      fxLayer.addChild(particleGfx);

      // Click handler: select NPC, inspect prop/door, or step toward clicked tile
      app.canvas.addEventListener('click', (ev) => {
        const rect = app.canvas.getBoundingClientRect();
        const tx = Math.floor(((ev.clientX - rect.left) / rect.width) * world.world.map.width);
        const ty = Math.floor(((ev.clientY - rect.top) / rect.height) * world.world.map.height);

        const cur = stateRef.current;
        const clickedNpc = Object.values(cur.snapshot.npcs).find(
          (n) => n.position.x === tx && n.position.y === ty
        );
        if (clickedNpc) {
          callbacksRef.current.onSelectNpc(clickedNpc.id);
          return;
        }
        const clickedProp = cur.world.world.map.props.find(
          (p) => p.position.x === tx && p.position.y === ty
        );
        if (clickedProp) {
          callbacksRef.current.onInteractTarget(clickedProp.id);
          return;
        }
        const clickedDoor = Object.values(cur.snapshot.doors).find(
          (d) => d.position.x === tx && d.position.y === ty
        );
        if (clickedDoor) {
          callbacksRef.current.onInteractTarget(clickedDoor.id);
          return;
        }

        const dx = tx - cur.snapshot.player.position.x;
        const dy = ty - cur.snapshot.player.position.y;
        if (Math.abs(dx) + Math.abs(dy) > 0) {
          if (Math.abs(dx) >= Math.abs(dy)) {
            callbacksRef.current.onMoveStep(Math.sign(dx), 0);
          } else {
            callbacksRef.current.onMoveStep(0, Math.sign(dy));
          }
        }
      });

      let tick = 0;
      const entityGfx = new PIXI.Graphics();
      const labelContainer = new PIXI.Container();
      dynamicLayer.addChild(entityGfx, labelContainer);

      const labelStyle = new PIXI.TextStyle({
        fontFamily: 'system-ui, sans-serif',
        fontSize: 10,
        fontWeight: '700',
        fill: '#f8fafc',
        stroke: { color: '#05070e', width: 3 },
      });

      // Pre-create reusable text labels so we never leak WebGL textures
      const labelPool = new Map<string, InstanceType<typeof PIXI.Text>>();
      const getLabel = (key: string, text: string) => {
        let t = labelPool.get(key);
        if (!t) {
          t = new PIXI.Text({ text, style: labelStyle });
          t.anchor.set(0.5, 1);
          labelContainer.addChild(t);
          labelPool.set(key, t);
        } else if (t.text !== text) {
          t.text = text;
        }
        t.visible = true;
        return t;
      };

      app.ticker.add(() => {
        tick += 0.06;
        const { world: w, snapshot: snap, selectedNpcId: selNpc, remotePeers: peers } = stateRef.current;

        entityGfx.clear();
        for (const t of labelPool.values()) t.visible = false;

        // 1. Doors
        for (const door of Object.values(snap.doors)) {
          const cx = door.position.x * tile;
          const cy = door.position.y * tile;
          const col = door.locked ? 0xf43f5e : 0x34d399;
          entityGfx.roundRect(cx + 4, cy + 4, tile - 8, tile - 8, 6).fill({ color: col, alpha: door.locked ? 0.55 : 0.22 });
          entityGfx.roundRect(cx + 4, cy + 4, tile - 8, tile - 8, 6).stroke({ color: col, width: 2 });
          const lbl = getLabel(`door_${door.id}`, door.locked ? 'LOCKED' : 'OPEN');
          lbl.position.set(cx + tile / 2, cy - 1);
        }

        // 2. Props
        for (const prop of w.world.map.props) {
          const cx = prop.position.x * tile + tile / 2;
          const cy = prop.position.y * tile + tile / 2;
          entityGfx.roundRect(cx - 14, cy - 12, 28, 24, 6).fill({ color: accentCol, alpha: 0.28 });
          entityGfx.roundRect(cx - 14, cy - 12, 28, 24, 6).stroke({ color: accentCol, width: 1.8 });
          const lbl = getLabel(`prop_${prop.id}`, prop.name.slice(0, 14));
          lbl.position.set(cx, cy - 14);
        }

        // 3. Collectible World Items (bobbing)
        const bob = Math.sin(tick * 2.2) * 3;
        for (const item of Object.values(snap.worldItems)) {
          if (item.pickedUp) continue;
          const cx = item.position.x * tile + tile / 2;
          const cy = item.position.y * tile + tile / 2 + bob;
          entityGfx.circle(cx, cy, 10).fill({ color: 0xfbbf24, alpha: 0.25 });
          entityGfx.circle(cx, cy, 6).fill(0xfbbf24);
          const lbl = getLabel(`item_${item.id}`, item.name.slice(0, 14));
          lbl.position.set(cx, cy - 10);
        }

        // 4. NPCs
        for (const npc of Object.values(snap.npcs)) {
          const def = w.npcs.find((n) => n.id === npc.id);
          const col = npc.alive ? hexToNum(def?.accentColor ?? '#38bdf8') : 0x64748b;
          const cx = npc.position.x * tile + tile / 2;
          const cy = npc.position.y * tile + tile / 2;

          if (selNpc === npc.id) {
            const pulse = 18 + Math.sin(tick * 3) * 2.5;
            entityGfx.circle(cx, cy, pulse).stroke({ color: 0xffffff, alpha: 0.9, width: 2 });
          }

          entityGfx.circle(cx, cy, 15).fill({ color: col, alpha: npc.alive ? 0.22 : 0.1 });
          entityGfx.circle(cx, cy, 11).fill(col);
          entityGfx.circle(cx, cy, 11).stroke({ color: 0xffffff, alpha: 0.55, width: 1.5 });

          const shortName = npc.name.split('(')[0].trim();
          const lbl = getLabel(`npc_${npc.id}`, npc.alive ? shortName : `✕ ${shortName}`);
          lbl.position.set(cx, cy - 15);
        }

        // 5. Remote Multiplayer Peers
        for (const peer of peers) {
          const cx = peer.x * tile + tile / 2;
          const cy = peer.y * tile + tile / 2;
          const col = hexToNum(peer.color, 0xa78bfa);
          entityGfx.circle(cx, cy, 13).fill({ color: col, alpha: 0.28 });
          entityGfx.circle(cx, cy, 8).fill(col);
          const lbl = getLabel(`peer_${peer.id}`, peer.name);
          lbl.position.set(cx, cy - 13);
        }

        // 6. Local Player
        const px = snap.player.position.x * tile + tile / 2;
        const py = snap.player.position.y * tile + tile / 2;
        entityGfx.circle(px, py, 16 + Math.sin(tick * 2.5) * 1.5).fill({ color: 0x38bdf8, alpha: 0.22 });
        entityGfx.circle(px, py, 11).fill(0xffffff);
        entityGfx.circle(px, py, 8).fill(0x0284c7);
        const plbl = getLabel('player_self', 'BẠN');
        plbl.position.set(px, py - 15);

        // 7. Ambient particles
        particleGfx.clear();
        for (const p of particles) {
          p.y = (p.y + p.vy) % height;
          particleGfx.circle(p.x, p.y, p.r).fill({ color: accentCol, alpha: 0.28 });
        }
      });

      cleanupApp = () => {
        app.destroy(true, { children: true });
      };
    }

    bootPixi();
    return () => {
      destroyed = true;
      cleanupApp?.();
    };
  }, [world.world.id, world.world.map.width, world.world.map.height, world.world.style]);

  return (
    <div
      ref={hostRef}
      style={{ width: '100%', minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      aria-label={`Bản đồ tương tác 2D ${world.world.title}`}
    />
  );
}
