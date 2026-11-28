import { ExtensionMessage, ExtensionResponse } from './types';

export interface RuntimeLike {
  sendMessage<T = unknown>(message: ExtensionMessage): Promise<ExtensionResponse<T>>;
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
