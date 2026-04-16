import { useCallback, useRef, useState } from "react";
import { createDecartClient, models, type ModelDefinition, type RealTimeClient } from "@decartai/sdk";

export type { ModelDefinition };

export const AVAILABLE_MODELS = {
  lucy2: models.realtime("lucy-2"),               // Character transform + face swap
  lucy_restyle: models.realtime("lucy-restyle-2"), // Art style transfer
} as const;

export type ModelKey = keyof typeof AVAILABLE_MODELS;

export interface WebRTCInitOptions {
  modelKey: ModelKey;
  facingMode: "user" | "environment";
  initialPrompt?: string;
  initialImage?: File | Blob | null;
  /** Callback for diagnostic logging */
  onLog?: (msg: string, type?: "info" | "error" | "warn") => void;
}

export function useWebRTC() {
  const [localMediaStream, setLocalMediaStream] = useState<MediaStream | null>(null);
  const [remoteMediaStream, setRemoteMediaStream] = useState<MediaStream | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionState, setConnectionState] = useState<string>("disconnected");
  const [streamResolution, setStreamResolution] = useState<string>("");

  const realtimeClientRef = useRef<RealTimeClient | null>(null);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);

  const initializeWebRTC = useCallback(
    async ({ modelKey, facingMode, initialPrompt, initialImage, onLog }: WebRTCInitOptions) => {
      onLog?.(`Initializing Decart: model=${modelKey}`, "info");

      try {
        const apiKey = import.meta.env.VITE_DECART_API_KEY;
        if (!apiKey) {
          onLog?.("VITE_DECART_API_KEY missing!", "error");
          setConnectionState("failed");
          return;
        }

        const decartClient = createDecartClient({ apiKey });
        const model = AVAILABLE_MODELS[modelKey];

        onLog?.(`Requesting camera (${facingMode}) at ${model.width}x${model.height} @ ${model.fps}fps...`);
        
        // Force the exact resolution and disable all browser optimizations
        const originalMediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode,
            frameRate: { ideal: model.fps, max: model.fps },
            width: { exact: model.width },
            height: { exact: model.height },
            // @ts-ignore - TS doesn't know about these advanced WebRTC properties
            resizeMode: "none",
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });

        // Track the actual resolution for the UI
        const videoTrack = originalMediaStream.getVideoTracks()[0];
        const settings = videoTrack.getSettings();
        setStreamResolution(`${settings.width || model.width}x${settings.height || model.height}`);

        setLocalMediaStream(originalMediaStream);
        setIsConnecting(true);
        setConnectionState("connecting");

        // Connection Timeout (20 seconds)
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
          if (connectionState === "connecting" || connectionState === "disconnected") {
            onLog?.("Connection timed out after 20s. GPU may be cold.", "error");
            rtClient?.disconnect();
            setConnectionState("failed");
          }
        }, 20000);

        const initialState: { prompt?: { text: string; enhance: boolean }; image?: File | Blob } = {};
        if (initialPrompt) initialState.prompt = { text: initialPrompt, enhance: true };
        if (initialImage) initialState.image = initialImage;

        onLog?.(
          `Handshaking with Decart... ${
            initialImage ? `(with ${Math.round(initialImage.size / 1024)}KB reference)` : ""
          }`
        );

        const rtClient = await decartClient.realtime.connect(
          originalMediaStream,
          {
            model,
            initialState: Object.keys(initialState).length > 0 ? initialState : undefined,
            onRemoteStream: (stream: MediaStream) => {
              onLog?.("Remote stream received! Rendering video...", "info");
              setRemoteMediaStream(stream);
              setIsConnecting(false);
              if (timeoutRef.current) clearTimeout(timeoutRef.current);
            },
          },
        );

        rtClient.on("connectionChange", (state) => {
          setConnectionState(state);
          onLog?.(`SDK State Change: ${state}`);
          if (state === "connected" || state === "generating") {
            setIsConnecting(false);
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
          }
        });

        rtClient.on("error", (err) => {
          onLog?.(`SDK Error [${err.code}]: ${err.message}`, "error");
          setConnectionState("failed");
          if (timeoutRef.current) clearTimeout(timeoutRef.current);
        });

        realtimeClientRef.current = rtClient;
      } catch (error: any) {
        onLog?.(`Fatal Error: ${error.message}`, "error");
        setIsConnecting(false);
        setConnectionState("failed");
      }
    },
    [connectionState]
  );

  const cleanupWebRTC = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    realtimeClientRef.current?.disconnect();
    realtimeClientRef.current = null;
    localMediaStream?.getTracks().forEach(track => track.stop());
    setRemoteMediaStream(null);
    setLocalMediaStream(null);
    setConnectionState("disconnected");
  }, [localMediaStream]);

  return {
    localMediaStream,
    remoteMediaStream,
    isConnecting,
    connectionState,
    streamResolution,
    realtimeClientRef,
    initializeWebRTC,
    cleanupWebRTC,
  };
}
