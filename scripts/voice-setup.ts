// Creates the voice agent in ElevenLabs once. It rings nobody.
// Needs ELEVENLABS_API_KEY, VOICE_SECRET and PUBLIC_URL in the environment.
import { voiceAgent } from "../api/_src/provider.ts";

const need = (name: string): string => process.env[name] ?? (() => { throw new Error(`Set ${name}`); })();
const send = async (path: string, body: object) => {
  const response = await fetch(`https://api.elevenlabs.io/v1/convai/${path}`, {
    method: "POST", headers: { "content-type": "application/json", "xi-api-key": need("ELEVENLABS_API_KEY") }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`ElevenLabs refused "${path}" with ${response.status}: ${(await response.text()).slice(0, 600)}`);
  return await response.json() as { secret_id: string; agent_id: string };
};
const { secret_id } = await send("secrets", { name: "dialtone-voice-secret", value: need("VOICE_SECRET") });
const { agent_id } = await send("agents/create", voiceAgent(new URL(need("PUBLIC_URL")).origin, secret_id));
console.log(`Made the voice agent. Save this as ELEVENLABS_AGENT_ID: ${agent_id}`);
