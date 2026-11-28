import { ExtensionMessage, ExtensionResponse } from './types';

export interface PortLike {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(fn: (msg: PortEvent) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
}

type PortEvent =
  | { type: 'PING' }
  | { type: 'PROGRESS'; text: string }
  | { type: 'RESULT'; ok: boolean; data?: unknown; error?: string };

export interface RuntimeLike {
  sendMessage<T = unknown>(message: ExtensionMessage): Promise<ExtensionResponse<T>>;
  connect?(info: { name: string }): PortLike;
}

function getRuntime(): RuntimeLike {
  const g = globalThis as unknown as {
    browser?: { runtime?: RuntimeLike };
    chrome?: { runtime?: RuntimeLike };
  };
  const runtime = g.browser?.runtime ?? g.chrome?.runtime;
  if (!runtime) {
    throw new Error('Extension runtime API is unavailable');
  }
  return runtime;
}

export async function sendExtensionMessage<T = unknown>(
  message: ExtensionMessage,
  runtime: RuntimeLike = getRuntime()
): Promise<T> {
  const response = await runtime.sendMessage<T>(message);
  if (!response) {
    throw new Error('No response from extension background script');
  }
  if (!response.ok) {
    throw new Error(response.error || 'Unknown extension error');
  }
  return response.data as T;
}

/**
 * Uses a long-lived runtime Port with keep-alive pings and live progress updates
 * so Firefox MV3 event pages never time out mid-request during large email analyses.
 */
export async function sendLongExtensionMessage<T = unknown>(
  message: ExtensionMessage,
  options: {
    runtime?: RuntimeLike;
    onProgress?: (text: string) => void;
  } = {}
): Promise<T> {
  const runtime = options.runtime ?? getRuntime();
  if (typeof runtime.connect !== 'function') {
    return sendExtensionMessage<T>(message, runtime);
  }

  return new Promise<T>((resolve, reject) => {
    const port = runtime.connect!({ name: 'ggf-long-task' });
    let settled = false;

    // Incoming messages from content -> background reset Firefox MV3's 30s event-page idle timer
    const keepAlive = setInterval(() => {
      if (!settled) {
        try {
          port.postMessage({ type: 'KEEPALIVE' });
        } catch {
          // Port closed
        }
      }
    }, 10_000);

    const stopKeepAlive = () => {
      clearInterval(keepAlive);
    };

    port.onMessage.addListener((ev: PortEvent) => {
      if (ev.type === 'PROGRESS') {
        options.onProgress?.(ev.text);
        return;
      }
      if (ev.type === 'RESULT') {
        settled = true;
        stopKeepAlive();
        port.disconnect();
        if (ev.ok) {
          resolve(ev.data as T);
        } else {
          reject(new Error(ev.error || 'Unknown extension error'));
        }
      }
    });

    port.onDisconnect.addListener(() => {
      if (!settled) {
        settled = true;
        stopKeepAlive();
        reject(new Error('Background task disconnected unexpectedly. Please try again.'));
      }
    });

    port.postMessage({ message });
  });
}
