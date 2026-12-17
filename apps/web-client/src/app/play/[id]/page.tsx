'use client';

import React, { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { VerseWorldDSL } from '@verseloom/verse-dsl';
import {
  apiFetch,
  ASSET_URL,
  AttributionGraph,
  MULTIPLAYER_WS_URL,
  NpcDialogueReply,
  SessionCreateResponse,
  WorldSnapshot,
} from '@/lib/api';
import { CanvasViewMode, PixiWorldCanvas, RemotePeer } from '@/components/PixiWorldCanvas';
import { AttributionTree } from '@/components/AttributionTree';
import { ModalDialog } from '@/components/ModalDialog';
import { ProceduralBgmEngine } from '@/lib/bgm';

interface ChatMessage {
  role: 'player' | 'npc' | 'system';
  speaker: string;
  text: string;
  meta?: string;
  audits?: Array<{ approved: boolean; reason: string }>;
  voiceProfile?: { voiceId: string; pitch: number; rate: number; tone: string };
}

interface MemoryItem {
  id: number;
  kind: string;
  content: string;
  importance: number;
  turn: number;
}

export default function PlayWorldPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: worldId } = use(params);
  const router = useRouter();

  const [sessionId, setSessionId] = useState<string>('');
  const [world, setWorld] = useState<VerseWorldDSL | null>(null);
  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [graph, setGraph] = useState<AttributionGraph | null>(null);
  const [yamlText, setYamlText] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected NPC & Right Panel Tabs
  const [activeTab, setActiveTab] = useState<'dialogue' | 'memory' | 'edit' | 'multiplayer' | 'graph'>('dialogue');
  const [selectedNpcId, setSelectedNpcId] = useState<string | null>(null);
  const [chatByNpc, setChatByNpc] = useState<Record<string, ChatMessage[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [toast, setToast] = useState<string>('');

  // 2D / 2.5D Isometric View & Procedural WebAudio BGM
  const [viewMode, setViewMode] = useState<CanvasViewMode>('2d');
  const [bgmOn, setBgmOn] = useState(false);
  const bgmRef = useRef<ProceduralBgmEngine | null>(null);

  // Live Chat-to-Edit state
  const [editInput, setEditInput] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editHistory, setEditHistory] = useState<Array<{ instruction: string; changes: string[]; commitHash: string; mode: string }>>([]);

  // NPC Memory Inspector
  const [npcMemories, setNpcMemories] = useState<MemoryItem[]>([]);
  const [npcPlan, setNpcPlan] = useState<string | null>(null);

  // Modals
  const [accuseOpen, setAccuseOpen] = useState(false);
  const [remixOpen, setRemixOpen] = useState(false);
  const [remixPrompt, setRemixPrompt] = useState('Đổi bối cảnh sang Tàu vũ trụ năm 2150 giữ nguyên cơ chế phá án');
  const [remixBusy, setRemixBusy] = useState(false);

  // Multiplayer WebSocket & Real WebRTC P2P Voice state
  const wsRef = useRef<WebSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRtcRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const [mpStatus, setMpStatus] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [remotePeers, setRemotePeers] = useState<RemotePeer[]>([]);
  const [mpChat, setMpChat] = useState<Array<{ playerName: string; text: string; color: string }>>([]);
  const [mpChatInput, setMpChatInput] = useState('');
  const [voiceMuted, setVoiceMuted] = useState(true);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  // 1. Initialize Playable Session (<3s zero-friction startup)
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setError(null);
      try {
        const [sess, detail] = await Promise.all([
          apiFetch<SessionCreateResponse>('/api/sessions', {
            method: 'POST',
            body: JSON.stringify({ worldId }),
          }),
          apiFetch<{ yaml: string }>(`/api/worlds/${worldId}`),
        ]);
        if (cancelled) return;
        setSessionId(sess.sessionId);
        setWorld(sess.world);
        setSnapshot(sess.snapshot);
        setGraph(sess.attributionGraph);
        setYamlText(detail.yaml);
        setViewMode(sess.world.world.renderMode === '2.5d_iso' ? '2.5d' : '2d');
        if (sess.world.npcs[0]) {
          setSelectedNpcId(sess.world.npcs[0].id);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [worldId]);

  // Cleanup WebAudio BGM on unmount or mood change
  useEffect(() => {
    return () => {
      bgmRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (bgmOn && world) {
      if (!bgmRef.current) bgmRef.current = new ProceduralBgmEngine();
      bgmRef.current.start(world.assetManifest.bgmMood || 'noir_rain');
    } else {
      bgmRef.current?.stop();
    }
  }, [bgmOn, world?.assetManifest.bgmMood]);

  // 2. Connect to Multiplayer Room WebSocket (2-8 players)
  useEffect(() => {
    if (!world) return;
    const playerName = `Player_${Math.floor(100 + Math.random() * 899)}`;
    const ws = new WebSocket(
      `${MULTIPLAYER_WS_URL}/?worldId=${encodeURIComponent(world.world.id)}&name=${encodeURIComponent(playerName)}&x=${world.world.spawn.x}&y=${world.world.spawn.y}`
    );
    wsRef.current = ws;

    const getOrCreatePeerConn = (peerId: string) => {
      const existing = peersRtcRef.current.get(peerId);
      if (existing) return existing;
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      pc.onicecandidate = (ev) => {
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'rtc_ice', targetId: peerId, candidate: ev.candidate }));
        }
      };
      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (!stream) return;
        let audio = remoteAudiosRef.current.get(peerId);
        if (!audio) {
          audio = new Audio();
          audio.autoplay = true;
          remoteAudiosRef.current.set(peerId, audio);
        }
        audio.srcObject = stream;
        void audio.play().catch(() => {});
      };
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }
      peersRtcRef.current.set(peerId, pc);
      return pc;
    };

    let selfId = '';
    ws.onopen = () => setMpStatus('connected');
    ws.onclose = () => setMpStatus('offline');
    ws.onerror = () => setMpStatus('offline');

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          type: string;
          self?: RemotePeer;
          players?: RemotePeer[];
          player?: RemotePeer;
          playerId?: string;
          fromId?: string;
          sdp?: RTCSessionDescriptionInit;
          candidate?: RTCIceCandidateInit;
          x?: number;
          y?: number;
          playerName?: string;
          text?: string;
          color?: string;
        };
        if (msg.type === 'room_joined' && msg.self && msg.players) {
          selfId = msg.self.id;
          setRemotePeers(msg.players.filter((p) => p.id !== selfId));
        } else if (msg.type === 'player_joined' && msg.player && msg.player.id !== selfId) {
          setRemotePeers((prev) => [...prev.filter((p) => p.id !== msg.player!.id), msg.player!]);
        } else if (msg.type === 'player_left' && msg.playerId) {
          setRemotePeers((prev) => prev.filter((p) => p.id !== msg.playerId));
          peersRtcRef.current.get(msg.playerId)?.close();
          peersRtcRef.current.delete(msg.playerId);
          remoteAudiosRef.current.delete(msg.playerId);
        } else if (msg.type === 'player_moved' && msg.playerId && typeof msg.x === 'number' && typeof msg.y === 'number') {
          setRemotePeers((prev) =>
            prev.map((p) => (p.id === msg.playerId ? { ...p, x: msg.x!, y: msg.y! } : p))
          );
        } else if (msg.type === 'chat' && msg.text && msg.playerName) {
          setMpChat((prev) => [
            ...prev.slice(-30),
            { playerName: msg.playerName!, text: msg.text!, color: msg.color ?? '#38bdf8' },
          ]);
        } else if (msg.type === 'rtc_offer' && msg.fromId && msg.sdp && typeof RTCPeerConnection !== 'undefined') {
          const pc = getOrCreatePeerConn(msg.fromId);
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'rtc_answer', targetId: msg.fromId, sdp: answer }));
        } else if (msg.type === 'rtc_answer' && msg.fromId && msg.sdp) {
          const pc = peersRtcRef.current.get(msg.fromId);
          if (pc) await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        } else if (msg.type === 'rtc_ice' && msg.fromId && msg.candidate) {
          const pc = peersRtcRef.current.get(msg.fromId);
          if (pc) await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        }
      } catch {
        // ignore malformed frames
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
      for (const pc of peersRtcRef.current.values()) pc.close();
      peersRtcRef.current.clear();
      for (const track of localStreamRef.current?.getTracks() ?? []) track.stop();
      localStreamRef.current = null;
    };
  }, [world?.world.id]);

  // 3. Movement handler ($0 local symbolic engine + multiplayer broadcast)
  const handleMoveStep = useCallback(
    async (dx: number, dy: number) => {
      if (!sessionId) return;
      try {
        const res = await apiFetch<{ ok: boolean; messages: string[]; snapshot: WorldSnapshot }>(
          `/api/sessions/${sessionId}/move`,
          { method: 'POST', body: JSON.stringify({ dx, dy }) }
        );
        setSnapshot(res.snapshot);
        if (res.messages.length > 0) showToast(res.messages.join(' • '));
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'move',
              x: res.snapshot.player.position.x,
              y: res.snapshot.player.position.y,
            })
          );
        }
      } catch {
        // ignore rapid move errors
      }
    },
    [sessionId, showToast]
  );

  const handleInteractTarget = useCallback(
    async (targetId: string) => {
      if (!sessionId) return;
      const res = await apiFetch<{ ok: boolean; messages: string[]; snapshot: WorldSnapshot }>(
        `/api/sessions/${sessionId}/interact`,
        { method: 'POST', body: JSON.stringify({ targetId }) }
      );
      setSnapshot(res.snapshot);
      if (res.messages.length > 0) showToast(res.messages.join(' • '));
    },
    [sessionId, showToast]
  );

  // Keyboard controls (WASD / Arrow keys / E to interact nearby)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        handleMoveStep(0, -1);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handleMoveStep(0, 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        handleMoveStep(-1, 0);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        handleMoveStep(1, 0);
      } else if ((e.key === 'e' || e.key === 'E') && snapshot && world) {
        // Interact with nearest adjacent NPC, Prop, or Door
        const { x, y } = snapshot.player.position;
        const nearNpc = Object.values(snapshot.npcs).find(
          (n) => Math.abs(n.position.x - x) + Math.abs(n.position.y - y) <= 2
        );
        if (nearNpc) {
          setSelectedNpcId(nearNpc.id);
          setActiveTab('dialogue');
          handleInteractTarget(nearNpc.id);
          return;
        }
        const nearProp = world.world.map.props.find(
          (p) => Math.abs(p.position.x - x) + Math.abs(p.position.y - y) <= 2
        );
        if (nearProp) {
          handleInteractTarget(nearProp.id);
          return;
        }
        const nearDoor = Object.values(snapshot.doors).find(
          (d) => Math.abs(d.position.x - x) + Math.abs(d.position.y - y) <= 2
        );
        if (nearDoor) handleInteractTarget(nearDoor.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleMoveStep, handleInteractTarget, snapshot, world]);

  // Refresh NPC memories when switching to Memory tab or selecting NPC
  const refreshMemories = useCallback(
    async (npcId: string) => {
      if (!sessionId) return;
      try {
        const res = await apiFetch<{ memories: MemoryItem[]; currentPlan: string | null }>(
          `/api/sessions/${sessionId}/memories/${npcId}`
        );
        setNpcMemories(res.memories);
        setNpcPlan(res.currentPlan);
      } catch {
        // ignore
      }
    },
    [sessionId]
  );

  useEffect(() => {
    if (selectedNpcId && sessionId) {
      refreshMemories(selectedNpcId);
    }
  }, [selectedNpcId, sessionId, refreshMemories]);

  // Play NPC voice via Asset Worker Kokoro/WAV synth with browser SpeechSynthesis fallback
  async function playNpcVoice(text: string, voice?: { voiceId: string; pitch: number; rate: number }) {
    try {
      const res = await fetch(`${ASSET_URL}/api/assets/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice_id: voice?.voiceId ?? 'kokoro_vn_neutral',
          pitch: voice?.pitch ?? 1.0,
          rate: voice?.rate ?? 1.0,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { audio_url: string };
        const audio = new Audio(`${ASSET_URL}${data.audio_url}`);
        await audio.play();
        return;
      }
    } catch {
      // Fallback to Web Speech API
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'vi-VN';
      u.pitch = voice?.pitch ?? 1.0;
      u.rate = voice?.rate ?? 1.0;
      window.speechSynthesis.speak(u);
    }
  }

  async function handleTalkSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionId || !selectedNpcId || !chatInput.trim()) return;
    const msg = chatInput.trim();
    setChatInput('');
    setSendingChat(true);

    setChatByNpc((prev) => ({
      ...prev,
      [selectedNpcId]: [...(prev[selectedNpcId] ?? []), { role: 'player', speaker: 'Bạn', text: msg }],
    }));

    try {
      const reply = await apiFetch<NpcDialogueReply>(`/api/sessions/${sessionId}/talk`, {
        method: 'POST',
        body: JSON.stringify({ npcId: selectedNpcId, message: msg }),
      });
      setSnapshot(reply.snapshot);

      const newMessages: ChatMessage[] = [];
      for (const rm of reply.ruleMessages) {
        newMessages.push({ role: 'system', speaker: 'VerseDSL Rule', text: rm });
      }
      newMessages.push({
        role: 'npc',
        speaker: reply.npcName,
        text: reply.replyText,
        meta: `${reply.tierUsed} • ${reply.cacheHit ? 'CACHE HIT ' : ''}${reply.latencyMs}ms • $${reply.estimatedCostUsd}${reply.reflectionTriggered ? ' • REFLECTED' : ''}`,
        audits: reply.proposalAudits.map((a) => ({ approved: a.approved, reason: a.reason })),
        voiceProfile: reply.voiceProfile,
      });

      setChatByNpc((prev) => ({
        ...prev,
        [selectedNpcId]: [...(prev[selectedNpcId] ?? []), ...newMessages],
      }));
      await refreshMemories(selectedNpcId);
    } catch (err) {
      showToast(`Lỗi hội thoại: ${(err as Error).message}`);
    } finally {
      setSendingChat(false);
    }
  }

  async function handleAccuse(npcId: string) {
    if (!sessionId) return;
    const res = await apiFetch<{ messages: string[]; snapshot: WorldSnapshot }>(
      `/api/sessions/${sessionId}/accuse`,
      { method: 'POST', body: JSON.stringify({ npcId }) }
    );
    setSnapshot(res.snapshot);
    setAccuseOpen(false);
    if (res.messages[0]) showToast(res.messages[0]);
  }

  async function handleRemix(e: React.FormEvent) {
    e.preventDefault();
    if (!world || !remixPrompt.trim()) return;
    setRemixBusy(true);
    try {
      const res = await apiFetch<{ world: { id: string } }>(`/api/worlds/${world.world.id}/remix`, {
        method: 'POST',
        body: JSON.stringify({ remixPrompt }),
      });
      setRemixOpen(false);
      router.push(`/play/${res.world.id}`);
    } finally {
      setRemixBusy(false);
    }
  }

  async function handleLiveEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!world || !editInput.trim()) return;
    const instruction = editInput.trim();
    setEditBusy(true);
    try {
      const res = await apiFetch<{
        mode: 'in_place_revision' | 'forked_revision';
        world: { id: string; dsl: VerseWorldDSL };
        commit: { hash: string };
        appliedChanges: string[];
        attributionGraph: AttributionGraph | null;
        yaml: string;
      }>(`/api/worlds/${world.world.id}/edit`, {
        method: 'POST',
        body: JSON.stringify({ instruction }),
      });

      setEditInput('');
      setEditHistory((prev) => [
        { instruction, changes: res.appliedChanges, commitHash: res.commit.hash, mode: res.mode },
        ...prev,
      ]);

      if (res.mode === 'forked_revision') {
        showToast(`Đã tạo nhánh Live Edit mới (${res.commit.hash}) — đang chuyển sang thế giới của bạn!`);
        router.push(`/play/${res.world.id}`);
        return;
      }

      // In-place revision: hot-reload DSL, start synced session, update canvas/YAML/DAG!
      setWorld(res.world.dsl);
      setYamlText(res.yaml);
      setGraph(res.attributionGraph);
      if (res.world.dsl.world.renderMode === '2.5d_iso') setViewMode('2.5d');
      const freshSess = await apiFetch<SessionCreateResponse>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ worldId: res.world.id }),
      });
      setSessionId(freshSess.sessionId);
      setSnapshot(freshSess.snapshot);
      showToast(`Đã áp dụng & commit ${res.commit.hash}: ${res.appliedChanges.join(' • ')}`);
    } catch (err) {
      showToast(`Lỗi Live Edit: ${(err as Error).message}`);
    } finally {
      setEditBusy(false);
    }
  }

  function handleSendMpChat(e: React.FormEvent) {
    e.preventDefault();
    if (!mpChatInput.trim() || wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'chat', text: mpChatInput.trim() }));
    setMpChatInput('');
  }

  if (loading) {
    return (
      <main style={{ maxWidth: 960, margin: '40px auto', padding: 20 }}>
        <div className="card">Đang khởi chạy Zero-Friction PixiJS Runtime &amp; Neuro-Symbolic Engine...</div>
      </main>
    );
  }

  if (error || !world || !snapshot) {
    return (
      <main style={{ maxWidth: 960, margin: '40px auto', padding: 20 }}>
        <div className="card" style={{ borderColor: 'var(--danger)' }}>
          Không thể tải thế giới: {error ?? 'Không tìm thấy dữ liệu'}
          <div style={{ marginTop: 12 }}>
            <Link href="/" className="btn">
              ← Quay lại Feed
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const selectedNpcDef = world.npcs.find((n) => n.id === selectedNpcId) ?? world.npcs[0];
  const selectedNpcState = selectedNpcDef ? snapshot.npcs[selectedNpcDef.id] : undefined;
  const activeChat = selectedNpcDef ? chatByNpc[selectedNpcDef.id] ?? [] : [];

  return (
    <main className="play-grid">
      {/* LEFT COLUMN: Zero-Friction PixiJS 2D Runtime + Controls + HUD */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="card" style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="badge">{world.world.style}</span>
                <span className="badge badge-gold">⏱ Còn {snapshot.timeRemaining} phút</span>
                <span className="badge badge-green">❤ HP {snapshot.player.hp}/{snapshot.player.maxHp}</span>
                <span className="badge badge-purple">
                  👥 Phòng {remotePeers.length + 1}/8 ({mpStatus})
                </span>
              </div>
              <h1 style={{ fontSize: '1.3rem', fontWeight: 800 }}>{world.world.title}</h1>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${viewMode === '2.5d' ? 'btn-primary' : ''}`}
                onClick={() => setViewMode((m) => (m === '2d' ? '2.5d' : '2d'))}
              >
                {viewMode === '2.5d' ? '🧊 2.5D Iso' : '🗺 2D Top-Down'}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${bgmOn ? 'btn-gold' : ''}`}
                onClick={() => setBgmOn((v) => !v)}
              >
                {bgmOn ? '🔊 BGM: Bật' : '🔇 BGM: Tắt'}
              </button>
              {world.world.isAccusationGame && snapshot.status === 'playing' && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => setAccuseOpen(true)}>
                  ⚖ Kết Tội (Accuse)
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setRemixOpen(true)}>
                ⑂ Remix Thế Giới Này
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href);
                  showToast('Đã sao chép đường link chơi ngay trong 3 giây!');
                }}
              >
                🔗 Chia Sẻ Link
              </button>
            </div>
          </div>

          {snapshot.status !== 'playing' && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 10,
                background: snapshot.status === 'won' ? 'rgba(52,211,153,0.16)' : 'rgba(244,63,94,0.16)',
                border: `1px solid ${snapshot.status === 'won' ? 'var(--success)' : 'var(--danger)'}`,
                fontWeight: 600,
              }}
            >
              {snapshot.status === 'won' ? '🏆 ' : '💀 '}
              {snapshot.statusMessage}
            </div>
          )}

          {toast && (
            <div
              style={{
                marginTop: 10,
                padding: '8px 12px',
                borderRadius: 8,
                background: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                fontSize: '0.84rem',
              }}
            >
              {toast}
            </div>
          )}
        </div>

        {/* PixiJS Hardware-Accelerated 2D / 2.5D Iso Map */}
        <div className="canvas-shell">
          <PixiWorldCanvas
            world={world}
            snapshot={snapshot}
            selectedNpcId={selectedNpcDef?.id ?? null}
            remotePeers={remotePeers}
            viewMode={viewMode}
            onSelectNpc={(nid) => {
              setSelectedNpcId(nid);
              setActiveTab('dialogue');
              handleInteractTarget(nid);
            }}
            onInteractTarget={handleInteractTarget}
            onMoveStep={handleMoveStep}
          />
          <div
            style={{
              padding: '10px 14px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: '0.82rem',
              color: 'var(--muted)',
            }}
          >
            <span>
              Điều khiển: <strong>WASD / Phím mũi tên</strong> để di chuyển • <strong>Click</strong> trực tiếp vào NPC /
              Đồ vật / Cửa • Phím <strong>E</strong> tương tác gần
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button type="button" className="btn btn-sm" onClick={() => handleMoveStep(0, -1)} aria-label="Đi lên">
                ↑
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleMoveStep(-1, 0)} aria-label="Sang trái">
                ←
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleMoveStep(0, 1)} aria-label="Đi xuống">
                ↓
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleMoveStep(1, 0)} aria-label="Sang phải">
                →
              </button>
            </div>
          </div>
        </div>

        {/* Symbolic State HUD: Inventory, Clues, Quests & Quick Props */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
          <div className="card" style={{ padding: 14 }}>
            <h2 style={{ fontSize: '0.86rem', color: 'var(--gold)', marginBottom: 8 }}>
              🎒 Túi Đồ ({snapshot.player.inventory.length})
            </h2>
            {snapshot.player.inventory.length === 0 ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Chưa có vật phẩm.</p>
            ) : (
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.82rem' }}>
                {snapshot.player.inventory.map((id) => {
                  const def = world.items.find((i) => i.id === id);
                  return (
                    <li key={id} className="badge badge-gold">
                      {def?.name ?? id}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="card" style={{ padding: 14 }}>
            <h2 style={{ fontSize: '0.86rem', color: 'var(--accent)', marginBottom: 8 }}>
              🔍 Manh Mối ({snapshot.player.clues.length}/{world.clues.length})
            </h2>
            {snapshot.player.clues.length === 0 ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Kiểm tra đồ vật &amp; hỏi chuyện NPC.</p>
            ) : (
              <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.78rem' }}>
                {snapshot.player.clues.map((cid) => {
                  const c = world.clues.find((x) => x.id === cid);
                  return (
                    <li key={cid} style={{ padding: '5px 8px', borderRadius: 7, background: '#0b0f1b' }}>
                      <strong>{c?.title ?? cid}</strong>
                      <div style={{ color: 'var(--muted)' }}>{c?.detail}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="card" style={{ padding: 14 }}>
            <h2 style={{ fontSize: '0.86rem', color: 'var(--success)', marginBottom: 8 }}>📜 Nhiệm Vụ</h2>
            <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.8rem' }}>
              {Object.values(snapshot.quests).map((q) => (
                <li key={q.id} style={{ padding: '6px 8px', borderRadius: 7, background: '#0b0f1b' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <strong>{q.title}</strong>
                    <span className={`badge ${q.status === 'completed' ? 'badge-green' : ''}`}>{q.status}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Neuro-Symbolic Dialogue, Generative Agents Memory, Multiplayer & Attribution Graph */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12, height: 'fit-content' }}>
        {/* NPC Selector Strip */}
        <div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 6 }}>
            Chọn NPC để đối thoại hoặc xem Trí nhớ thật (Generative Agents):
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {world.npcs.map((n) => {
              const st = snapshot.npcs[n.id];
              const isSel = selectedNpcDef?.id === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  className={`btn btn-sm ${isSel ? 'btn-primary' : ''}`}
                  onClick={() => setSelectedNpcId(n.id)}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 99,
                      background: st?.alive ? n.accentColor : '#64748b',
                    }}
                  />
                  {n.name.split('(')[0].trim()}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inspector Tabs */}
        <div style={{ display: 'flex', gap: 6, borderBottom: '1px solid var(--border)', paddingBottom: 10, flexWrap: 'wrap' }}>
          {(
            [
              ['dialogue', '💬 Đối thoại'],
              ['memory', '🧠 Trí nhớ'],
              ['edit', '✨ Sửa Chat'],
              ['multiplayer', `👥 Phòng (${remotePeers.length + 1})`],
              ['graph', '⑂ Git & Diff'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${activeTab === key ? 'btn-primary' : ''}`}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: Neuro-Symbolic NPC Dialogue */}
        {activeTab === 'dialogue' && selectedNpcDef && selectedNpcState && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ padding: 10, borderRadius: 10, background: '#0b0f1b', fontSize: '0.82rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong>{selectedNpcDef.name}</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <span className="badge badge-green">Trust: {selectedNpcState.trust}</span>
                  <span className={`badge ${selectedNpcState.alive ? 'badge-green' : 'badge-red'}`}>
                    {selectedNpcState.alive ? 'ALIVE' : 'DEAD'}
                  </span>
                </div>
              </div>
              <div style={{ color: 'var(--muted)', marginBottom: 6 }}>{selectedNpcDef.persona}</div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {selectedNpcDef.keywords.slice(0, 4).map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '3px 8px', fontSize: '0.74rem' }}
                    onClick={() => setChatInput(`Hãy kể cho tôi về "${kw}" đi!`)}
                  >
                    Hỏi: {kw}
                  </button>
                ))}
              </div>
            </div>

            <div
              style={{
                minHeight: 250,
                maxHeight: 360,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 8,
                borderRadius: 10,
                background: '#070a13',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ padding: 10, borderRadius: 10, background: '#131a2c', fontSize: '0.85rem' }}>
                <strong>{selectedNpcDef.name}:</strong> {selectedNpcDef.greeting}
              </div>

              {activeChat.map((m, idx) => (
                <div
                  key={idx}
                  style={{
                    alignSelf: m.role === 'player' ? 'flex-end' : 'flex-start',
                    maxWidth: '92%',
                    padding: '9px 12px',
                    borderRadius: 11,
                    background:
                      m.role === 'player'
                        ? 'rgba(2, 132, 199, 0.28)'
                        : m.role === 'system'
                        ? 'rgba(245, 158, 11, 0.16)'
                        : '#141b2e',
                    border: '1px solid var(--border)',
                    fontSize: '0.85rem',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.76rem', color: 'var(--muted)', marginBottom: 3 }}>
                    {m.speaker}
                  </div>
                  <div>{m.text}</div>
                  {m.meta && (
                    <div
                      className="mono"
                      style={{
                        marginTop: 6,
                        fontSize: '0.7rem',
                        color: 'var(--accent)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <span>{m.meta}</span>
                      {m.role === 'npc' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                          onClick={() => playNpcVoice(m.text, m.voiceProfile)}
                        >
                          🔊 Nghe giọng
                        </button>
                      )}
                    </div>
                  )}
                  {m.audits && m.audits.length > 0 && (
                    <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {m.audits.map((a, ai) => (
                        <span
                          key={ai}
                          className={`badge ${a.approved ? 'badge-green' : 'badge-red'}`}
                          style={{ fontSize: '0.68rem' }}
                        >
                          {a.approved ? '✓ Gate Approved:' : '✕ Gate Blocked:'} {a.reason}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleTalkSubmit} style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder={`Hỏi ${selectedNpcDef.name}...`}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={sendingChat}
              />
              <button type="submit" className="btn btn-primary" disabled={sendingChat}>
                {sendingChat ? '...' : 'Gửi'}
              </button>
            </form>
          </div>
        )}

        {/* TAB 2: Stanford Generative Agents Memory Stream Inspector */}
        {activeTab === 'memory' && selectedNpcDef && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
              Cơ sở dữ liệu SQLite riêng biệt cho thế giới <code className="mono">{world.world.id}</code> (Memory Stream
              → Reflection → Planning).
            </div>
            <div className="card" style={{ padding: 10, background: '#0b0f1b' }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--accent)', fontWeight: 700 }}>KẾ HOẠCH HIỆN TẠI (PLAN)</div>
              <div style={{ fontSize: '0.84rem', marginTop: 4 }}>
                {npcPlan ?? 'Chưa kích hoạt Reflection — tiếp tục trò chuyện để NPC tự phản chiếu & lập kế hoạch.'}
              </div>
            </div>

            <div style={{ maxHeight: 330, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {npcMemories.length === 0 ? (
                <p style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  Chưa có ký ức nào được ghi cho {selectedNpcDef.name}.
                </p>
              ) : (
                npcMemories.map((mem) => (
                  <div key={mem.id} style={{ padding: 10, borderRadius: 10, background: '#0b0f1b', fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                      <span
                        className={`badge ${
                          mem.kind === 'reflection'
                            ? 'badge-purple'
                            : mem.kind === 'plan'
                            ? 'badge-gold'
                            : ''
                        }`}
                      >
                        {mem.kind.toUpperCase()}
                      </span>
                      <span className="badge badge-green">Importance: {mem.importance}/10</span>
                      <span className="mono" style={{ color: 'var(--muted)', fontSize: '0.72rem' }}>
                        turn #{mem.turn}
                      </span>
                    </div>
                    <div>{mem.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 2.5: Live Chat-to-Edit World */}
        {activeTab === 'edit' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: '0.82rem', color: 'var(--muted)', lineHeight: 1.5 }}>
              <strong>Chat-to-Edit Live:</strong> gõ yêu cầu chỉnh sửa bằng ngôn ngữ tự nhiên → chạy{' '}
              <code className="mono">Static Validator</code> → commit trực tiếp trên Git-for-Worlds (tự tạo nhánh
              Remix nếu là thế giới của tác giả khác).
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[
                'Đổi thời gian thành 15 phút',
                'Thêm NPC Thám Tử Phong',
                'Thêm vật phẩm Chìa Khóa Vàng',
                'Đổi phong cách sang Cyberpunk',
                'Bật chế độ 2.5D Isometric',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn btn-sm"
                  style={{ fontSize: '0.74rem' }}
                  onClick={() => setEditInput(preset)}
                >
                  + {preset}
                </button>
              ))}
            </div>

            <form onSubmit={handleLiveEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                className="textarea"
                rows={3}
                placeholder="Ví dụ: Thêm NPC Thám Tử Phong, đổi thời gian thành 15 phút, bật chế độ 2.5D..."
                value={editInput}
                onChange={(e) => setEditInput(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary" disabled={editBusy}>
                {editBusy ? 'Đang biên dịch & kiểm chứng DSL...' : '✨ Áp Dụng & Commit Phiên Bản Mới'}
              </button>
            </form>

            {editHistory.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                {editHistory.map((item, idx) => (
                  <div key={idx} style={{ padding: 9, borderRadius: 9, background: '#0b0f1b', fontSize: '0.78rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <strong>{item.instruction}</strong>
                      <span className="badge badge-gold mono">{item.commitHash}</span>
                    </div>
                    <div style={{ color: 'var(--success)' }}>{item.changes.join(' • ')}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Real-time Multiplayer & Voice Room */}
        {activeTab === 'multiplayer' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="badge badge-green">Trạng thái: {mpStatus}</span>
              <button
                type="button"
                className={`btn btn-sm ${voiceMuted ? '' : 'btn-primary'}`}
                onClick={async () => {
                  const nextMuted = !voiceMuted;
                  if (!nextMuted) {
                    try {
                      if (!localStreamRef.current && navigator.mediaDevices?.getUserMedia) {
                        localStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
                      }
                      for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
                        track.enabled = true;
                      }
                      // Initiate WebRTC offers to all currently connected peers in the room
                      if (typeof RTCPeerConnection !== 'undefined' && wsRef.current?.readyState === WebSocket.OPEN) {
                        for (const peer of remotePeers) {
                          let pc = peersRtcRef.current.get(peer.id);
                          if (!pc) {
                            pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
                            pc.onicecandidate = (ev) => {
                              if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
                                wsRef.current.send(
                                  JSON.stringify({ type: 'rtc_ice', targetId: peer.id, candidate: ev.candidate })
                                );
                              }
                            };
                            peersRtcRef.current.set(peer.id, pc);
                          }
                          for (const track of localStreamRef.current?.getTracks() ?? []) {
                            pc.addTrack(track, localStreamRef.current!);
                          }
                          const offer = await pc.createOffer();
                          await pc.setLocalDescription(offer);
                          wsRef.current.send(JSON.stringify({ type: 'rtc_offer', targetId: peer.id, sdp: offer }));
                        }
                      }
                    } catch {
                      showToast('Không thể truy cập Microphone — bật quyền mic trên trình duyệt để dùng WebRTC Voice.');
                      return;
                    }
                  } else {
                    for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
                      track.enabled = false;
                    }
                  }
                  setVoiceMuted(nextMuted);
                  wsRef.current?.send(JSON.stringify({ type: 'voice_toggle', muted: nextMuted }));
                }}
              >
                {voiceMuted ? '🎙 Bật Voice WebRTC' : '🔊 Đang bật Mic (WebRTC)'}
              </button>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Mở cùng URL này ở tab trình duyệt thứ 2 để thấy avatar 2–8 người chơi đồng bộ thời gian thực trên bản đồ
              PixiJS!
            </p>
            <div
              style={{
                height: 220,
                overflowY: 'auto',
                background: '#070a13',
                borderRadius: 10,
                padding: 10,
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: '0.82rem',
              }}
            >
              {mpChat.length === 0 ? (
                <span style={{ color: 'var(--muted)' }}>Chưa có tin nhắn phòng...</span>
              ) : (
                mpChat.map((c, i) => (
                  <div key={i}>
                    <strong style={{ color: c.color }}>{c.playerName}: </strong>
                    {c.text}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendMpChat} style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="Nhắn với bạn chơi cùng phòng..."
                value={mpChatInput}
                onChange={(e) => setMpChatInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Gửi
              </button>
            </form>
          </div>
        )}

        {/* TAB 4: Interactive Git-for-Worlds Attribution DAG, CAS Diff & VerseDSL YAML */}
        {activeTab === 'graph' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {graph && (
              <AttributionTree worldId={world.world.id} commitHash={graph.commit.hash} graph={graph} />
            )}

            <pre
              className="mono"
              style={{
                background: '#060810',
                border: '1px solid var(--border)',
                borderRadius: 10,
                padding: 10,
                fontSize: '0.72rem',
                maxHeight: 240,
                overflow: 'auto',
                color: '#cbd5e1',
              }}
            >
              {yamlText}
            </pre>
          </div>
        )}
      </div>

      {/* Accuse Suspect Modal */}
      <ModalDialog
        open={accuseOpen}
        onClose={() => setAccuseOpen(false)}
        title="⚖ Kết Tội Nghi Phạm (Chỉ 1 lần duy nhất!)"
      >
        <p style={{ fontSize: '0.88rem', color: 'var(--muted)', marginBottom: 14 }}>
          Bạn đã thu thập {snapshot.player.clues.length}/{world.clues.length} manh mối. Chọn đúng kẻ ẩn mặt để chiến
          thắng:
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {world.npcs.map((n) => (
            <button
              key={n.id}
              type="button"
              className="btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => handleAccuse(n.id)}
            >
              <span>
                <strong>{n.name}</strong> — <small style={{ color: 'var(--muted)' }}>{n.role}</small>
              </span>
              <span className="badge badge-red">Kết tội</span>
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* 1-Click Remix Modal */}
      <ModalDialog
        open={remixOpen}
        onClose={() => setRemixOpen(false)}
        title={`⑂ 1-Click Remix: ${world.world.title}`}
      >
        <form onSubmit={handleRemix} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>
            Rẽ nhánh thế giới này trên Git-for-Worlds: giữ nguyên cấu trúc bản đồ và luật chơi xác định, biến hóa bối
            cảnh mới trong vài giây.
          </p>
          <textarea
            className="textarea"
            rows={3}
            value={remixPrompt}
            onChange={(e) => setRemixPrompt(e.target.value)}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setRemixOpen(false)}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={remixBusy}>
              {remixBusy ? 'Đang tạo nhánh Remix...' : 'Tạo Remix & Chơi Ngay'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </main>
  );
}
