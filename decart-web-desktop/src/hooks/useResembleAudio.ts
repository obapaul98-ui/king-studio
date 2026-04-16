import { useState, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';

export function useResembleAudio() {
  const [isAudioConnected, setIsAudioConnected] = useState(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeVoiceRef = useRef<string>('');

  const synthesizeAndPlay = async (audioBlob: Blob) => {
    try {
      if (!activeVoiceRef.current) return;
      if (!supabase) {
        console.warn('[Resemble] Supabase not configured — skipping STS upload');
        return;
      }

      const fileName = `temp_${Date.now()}.webm`;
      const { error } = await supabase.storage
        .from('resemble-temp')
        .upload(fileName, audioBlob, { contentType: 'audio/webm' });

      if (error) {
        console.error('[Resemble] Supabase upload error:', error.message);
        return;
      }

      const { data: publicUrlData } = supabase.storage
        .from('resemble-temp')
        .getPublicUrl(fileName);

      const publicUrl = publicUrlData.publicUrl;
      const apiKey = import.meta.env.VITE_RESEMBLE_API_KEY;

      const res = await fetch('/resemble-synthesize/synthesize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          voice_uuid: activeVoiceRef.current,
          data: `<resemble:convert src="${publicUrl}"></resemble:convert>`,
          sample_rate: 44100,
          output_format: 'wav',
        }),
      });

      const responseData = await res.json();

      if (responseData.success && responseData.audio_content && audioContextRef.current) {
        const audioDataStr = atob(responseData.audio_content);
        const ab = new ArrayBuffer(audioDataStr.length);
        const view = new Uint8Array(ab);
        for (let i = 0; i < audioDataStr.length; i++) {
          view[i] = audioDataStr.charCodeAt(i);
        }
        const audioBuffer = await audioContextRef.current.decodeAudioData(ab);
        const source = audioContextRef.current.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContextRef.current.destination);
        source.start(0);
      }

      // Cleanup temp file
      supabase.storage.from('resemble-temp').remove([fileName]);
    } catch (e) {
      console.error('[Resemble] STS error:', e);
    }
  };

  const connectResembleAudio = useCallback(async (voiceUuid: string) => {
    try {
      activeVoiceRef.current = voiceUuid;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
      audioContextRef.current = new AudioContextCtor();

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';

      mediaRecorderRef.current = new MediaRecorder(stream, { mimeType });

      mediaRecorderRef.current.ondataavailable = (e) => {
        if (e.data.size > 0) {
          synthesizeAndPlay(e.data);
        }
      };

      mediaRecorderRef.current.start();

      // Request data every 5 seconds for near-realtime STS
      recordingIntervalRef.current = setInterval(() => {
        if (mediaRecorderRef.current?.state === 'recording') {
          mediaRecorderRef.current.requestData();
        }
      }, 5000);

      setIsAudioConnected(true);
    } catch (e) {
      console.error('[Resemble] Failed to start audio engine:', e);
    }
  }, []);

  const disconnectResembleAudio = useCallback(() => {
    if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
    if (mediaRecorderRef.current?.state !== 'inactive') mediaRecorderRef.current?.stop();
    mediaStreamRef.current?.getTracks().forEach(t => t.stop());
    audioContextRef.current?.close();
    setIsAudioConnected(false);
  }, []);

  return { isAudioConnected, connectResembleAudio, disconnectResembleAudio };
}
