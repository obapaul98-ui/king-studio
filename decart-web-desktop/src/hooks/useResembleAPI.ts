import { useState, useCallback } from 'react';

export type VoiceData = {
  uuid: string;
  name: string;
  status: string;
};

export function useResembleAPI() {
  const [voices, setVoices] = useState<VoiceData[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const getApiKey = () => import.meta.env.VITE_RESEMBLE_API_KEY as string;

  const fetchVoices = useCallback(async () => {
    try {
      const apiKey = getApiKey();
      if (!apiKey) {
        console.warn('[Resemble] No API key — skipping voice fetch');
        return;
      }
      const response = await fetch('/resemble-api/api/v2/voices', {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      if (!response.ok) {
        console.warn('[Resemble] Voice fetch returned', response.status);
        return;
      }
      const data = await response.json();
      if (data?.items) {
        setVoices(data.items.map((item: any) => ({
          uuid: item.uuid,
          name: item.name,
          status: item.status,
        })));
      }
    } catch (e: any) {
      console.error('[Resemble] fetchVoices error:', e.message);
    }
  }, []);

  const createRapidClone = useCallback(async (file: File, voiceName: string): Promise<string | null> => {
    setIsProcessing(true);
    setApiError(null);
    try {
      const apiKey = getApiKey();
      if (!apiKey) throw new Error('Missing Resemble API Key');

      // 1. Create voice
      const createRes = await fetch('/resemble-api/api/v2/voices', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: voiceName, voice_type: 'rapid' }),
      });
      const createData = await createRes.json();
      if (!createData?.item?.uuid) throw new Error('Failed to create voice');
      const voiceUuid = createData.item.uuid;

      // 2. Upload audio file as dataset
      const formData = new FormData();
      formData.append('file', file);
      formData.append('name', 'Recording 1');
      formData.append('text', 'Sample text matching recording content.');
      formData.append('is_active', 'true');
      formData.append('emotion', 'neutral');

      await fetch(`/resemble-api/api/v2/voices/${voiceUuid}/recordings`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        body: formData,
      });

      // 3. Trigger build
      await fetch(`/resemble-api/api/v2/voices/${voiceUuid}/build`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });

      await fetchVoices();
      return voiceUuid;
    } catch (e: any) {
      setApiError(e.message);
      return null;
    } finally {
      setIsProcessing(false);
    }
  }, [fetchVoices]);

  return { voices, isProcessing, apiError, fetchVoices, createRapidClone };
}
