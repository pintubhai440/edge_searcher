import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  auditMissionWithJarvis,
  chatWithJarvis,
  generateMeaningfulQueries,
  getApiTelemetrySnapshot,
  verifyGeminiApiKeyLive,
  visionInspectEdgeFrame,
} from './server/gemini.ts';
import {
  generateJarvisPythonScript,
  generateReadmeTxt,
  generateRequirementsTxt,
  generateStartBat,
} from './server/windowsAgentBuilder.ts';
import { buildZipBuffer } from './server/zipBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let localBridgeProcess: ChildProcess | null = null;

function isBridgePortListening(): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true;
        sock.destroy();
        resolve(ok);
      }
    };
    sock.setTimeout(600);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(8765, '127.0.0.1');
  });
}

function resolveWindowsPythonExe(): string | null {
  if (process.platform !== 'win32') return null;
  const venvPython = path.join(__dirname, '.jarvis_venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvPython)) {
    return venvPython;
  }
  return 'python';
}

async function ensureWindowsLocalAgent(): Promise<{
  isWindowsHost: boolean;
  alreadyRunning: boolean;
  started: boolean;
  error?: string;
}> {
  if (process.platform !== 'win32') {
    return { isWindowsHost: false, alreadyRunning: false, started: false };
  }

  if (await isBridgePortListening()) {
    return { isWindowsHost: true, alreadyRunning: true, started: false };
  }

  if (localBridgeProcess && localBridgeProcess.exitCode === null) {
    return { isWindowsHost: true, alreadyRunning: true, started: false };
  }

  try {
    const agentDir = path.join(__dirname, '.jarvis_local_agent');
    fs.mkdirSync(agentDir, { recursive: true });
    const scriptPath = path.join(agentDir, 'jarvis_edge_agent.py');
    fs.writeFileSync(scriptPath, generateJarvisPythonScript(), 'utf8');
    fs.writeFileSync(path.join(agentDir, 'requirements.txt'), generateRequirementsTxt(), 'utf8');

    const pyExe = resolveWindowsPythonExe();
    if (!pyExe) {
      return {
        isWindowsHost: true,
        alreadyRunning: false,
        started: false,
        error: 'Python executable not found.',
      };
    }

    localBridgeProcess = spawn(pyExe, ['-u', scriptPath], {
      cwd: agentDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
      },
    });

    localBridgeProcess.on('exit', (code) => {
      if (code !== null && code !== 0) {
        console.warn(`[J.A.R.V.I.S.] Local Edge Bridge exited with code ${code}`);
      }
      localBridgeProcess = null;
    });

    return { isWindowsHost: true, alreadyRunning: false, started: true };
  } catch (err) {
    return {
      isWindowsHost: true,
      alreadyRunning: false,
      started: false,
      error: err instanceof Error ? err.message : 'Failed to launch Windows Edge Bridge',
    };
  }
}

function openChromeLocalHud(url: string) {
  if (process.platform !== 'win32') return;
  const candidates = [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean);

  const chromePath = candidates.find((p) => fs.existsSync(p));
  try {
    if (chromePath) {
      spawn(chromePath, [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // ignore browser launch failure
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '14mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Real-time Gemini API key status, rate-limit cooldowns, and quota telemetry
  app.get('/api/jarvis/api-telemetry', (_req, res) => {
    res.json({ telemetry: getApiTelemetrySnapshot() });
  });

  // Live API key authenticity check & voice-ready summary
  app.post('/api/jarvis/verify-api', async (req, res) => {
    try {
      const lang =
        req.body?.voiceLanguage === 'en-GB' || req.body?.voiceLanguage === 'en-IN'
          ? req.body.voiceLanguage
          : 'hi-IN';
      const result = await verifyGeminiApiKeyLive(lang);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'API verification failed.';
      res.status(500).json({ error: message, telemetry: getApiTelemetrySnapshot() });
    }
  });

  // Generate meaningful, duplicate-free human-like search queries via Gemini
  app.post('/api/jarvis/generate-queries', async (req, res) => {
    try {
      const { profiles, topicFocus, excludeQueries } = req.body ?? {};
      if (!Array.isArray(profiles) || profiles.length === 0) {
        res.status(400).json({ error: 'At least one enabled profile is required.' });
        return;
      }
      const assignments = await generateMeaningfulQueries({
        profiles,
        topicFocus: typeof topicFocus === 'string' ? topicFocus : '',
        excludeQueries: Array.isArray(excludeQueries) ? excludeQueries : [],
      });
      res.json({ assignments });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate queries.';
      res.status(500).json({ error: message });
    }
  });

  // Interactive J.A.R.V.I.S. conversation & command intent classification
  app.post('/api/jarvis/chat', async (req, res) => {
    try {
      const { message, history, context } = req.body ?? {};
      if (!message || typeof message !== 'string') {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }
      const result = await chatWithJarvis({
        message,
        history: Array.isArray(history) ? history : [],
        context: context ?? {
          bridgeConnected: false,
          missionState: 'idle',
          activeDoubt: null,
          profilesSummary: '',
          voiceLanguage: 'en-GB',
        },
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Jarvis reasoning failed.';
      res.status(500).json({ error: message });
    }
  });

  // AI Mission Inspector / Mistake & Completion Audit Agent
  app.post('/api/jarvis/audit-mission', async (req, res) => {
    try {
      const body = req.body ?? {};
      const report = await auditMissionWithJarvis({
        bridgeConnected: Boolean(body.bridgeConnected),
        missionState: typeof body.missionState === 'string' ? body.missionState : 'idle',
        voiceLanguage: body.voiceLanguage || 'hi-IN',
        profiles: Array.isArray(body.profiles) ? body.profiles : [],
        auditEvents: Array.isArray(body.auditEvents) ? body.auditEvents : [],
        logs: Array.isArray(body.logs) ? body.logs : [],
        evidenceFrames: Array.isArray(body.evidenceFrames) ? body.evidenceFrames : [],
        settings: body.settings ?? {
          minDelaySec: 6,
          maxDelaySec: 11,
          checkRewardsDashboard: true,
          autoClaimPoints: true,
          clickFirstResult: false,
          voiceSource: 'hud',
        },
      });
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Mission inspection failed.';
      res.status(500).json({ error: message });
    }
  });

  // Live Vision Eyes endpoint for Windows Agent & Live Eye Inspector
  app.post('/api/jarvis/vision-locate', async (req, res) => {
    try {
      const body = req.body ?? {};
      if (!body.imageBase64 || typeof body.imageBase64 !== 'string') {
        res.status(400).json({ error: 'imageBase64 is required.' });
        return;
      }
      const vision = await visionInspectEdgeFrame({
        imageBase64: body.imageBase64,
        mimeType: body.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
        goal:
          body.goal === 'read_rewards' ||
          body.goal === 'inspect_live' ||
          body.goal === 'find_rewards_badge' ||
          body.goal === 'claim_rewards' ||
          body.goal === 'find_keep_earning'
            ? body.goal
            : 'find_search_box',
      });
      res.json(vision);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Vision inspection failed.';
      res.status(500).json({ error: message });
    }
  });

  // Return source code preview for inspection
  app.get('/api/agent/preview', (_req, res) => {
    res.json({
      pythonScript: generateJarvisPythonScript(),
      startBat: generateStartBat(),
      requirementsTxt: generateRequirementsTxt(),
      readmeTxt: generateReadmeTxt(),
    });
  });

  // Download complete Windows Local Agent ZIP bundle
  app.get('/api/agent/download-zip', (_req, res) => {
    const zipBuffer = buildZipBuffer([
      { name: 'jarvis_edge_agent.py', content: generateJarvisPythonScript() },
      { name: 'start_jarvis.bat', content: generateStartBat() },
      { name: 'requirements.txt', content: generateRequirementsTxt() },
      { name: 'README.txt', content: generateReadmeTxt() },
    ]);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="jarvis-windows-edge-agent.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  // Auto-ensure local Windows Python Edge Agent when running locally on Windows
  app.post('/api/local-agent/ensure', async (_req, res) => {
    const result = await ensureWindowsLocalAgent();
    res.json(result);
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', async () => {
    console.log(`J.A.R.V.I.S. server listening on http://localhost:${PORT}`);
    if (process.platform === 'win32') {
      const bridgeResult = await ensureWindowsLocalAgent();
      if (bridgeResult.started) {
        console.log('[J.A.R.V.I.S.] Integrated Windows Edge Bridge started inside this terminal.');
      } else if (bridgeResult.alreadyRunning) {
        console.log('[J.A.R.V.I.S.] Windows Edge Bridge already active on http://127.0.0.1:8765.');
      }
      if (process.env.JARVIS_AUTO_OPEN_CHROME === '1') {
        setTimeout(() => openChromeLocalHud(`http://localhost:${PORT}`), 1100);
      }
    }
  });
}

const shutdownBridge = () => {
  if (localBridgeProcess && localBridgeProcess.exitCode === null) {
    try {
      localBridgeProcess.kill();
    } catch {
      // ignore
    }
  }
  process.exit(0);
};

process.on('SIGINT', shutdownBridge);
process.on('SIGTERM', shutdownBridge);

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
