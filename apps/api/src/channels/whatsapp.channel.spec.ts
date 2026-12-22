import { createHmac } from 'node:crypto';
import { WhatsAppChannel } from './whatsapp.channel.js';

const APP_SECRET = 'app-secret';

function body(messages: unknown[]): string {
  return JSON.stringify({ entry: [{ changes: [{ value: { messages } }] }] });
}

describe('WhatsAppChannel', () => {
  let channel: WhatsAppChannel;

  beforeEach(() => {
    vi.stubEnv('WHATSAPP_TOKEN', 'token');
    vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '123456');
    vi.stubEnv('WHATSAPP_APP_SECRET', APP_SECRET);
    vi.stubEnv('WHATSAPP_VERIFY_TOKEN', 'verify-me');
    channel = new WhatsAppChannel();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers the verification handshake only with the right token', () => {
    expect(channel.verifyChallenge('subscribe', 'verify-me', 'challenge-1')).toBe('challenge-1');
    expect(channel.verifyChallenge('subscribe', 'wrong', 'challenge-1')).toBeNull();
    expect(channel.verifyChallenge('unsubscribe', 'verify-me', 'challenge-1')).toBeNull();
  });

  it('verifies the sha256 body signature', () => {
    const raw = body([{ id: 'wamid.1', from: '15550001111', type: 'text', text: { body: '480' } }]);
    const signature = createHmac('sha256', APP_SECRET).update(raw).digest('hex');

    expect(
      channel.verifyWebhook({
        headers: { 'x-hub-signature-256': `sha256=${signature}` },
        url: 'https://api.example.com/api/webhooks/whatsapp',
        rawBody: raw,
        params: {},
      }),
    ).toBe(true);

    expect(
      channel.verifyWebhook({
        headers: { 'x-hub-signature-256': 'sha256=deadbeef' },
        url: 'https://api.example.com/api/webhooks/whatsapp',
        rawBody: raw,
        params: {},
      }),
    ).toBe(false);
  });

  it('parses text, image and audio messages', () => {
    const raw = body([
      { id: 'wamid.1', from: '15550001111', type: 'text', text: { body: '480 home depot' } },
      { id: 'wamid.2', from: '15550001111', type: 'image', image: { id: 'media-1', mime_type: 'image/jpeg' } },
      { id: 'wamid.3', from: '15550001111', type: 'audio', audio: { id: 'media-2', mime_type: 'audio/ogg' } },
    ]);

    const messages = channel.parseWebhook({ rawBody: raw, params: {} });

    expect(messages).toHaveLength(3);
    expect(messages[0].body).toBe('480 home depot');
    expect(messages[1].media).toEqual([{ ref: 'media-1', contentType: 'image/jpeg' }]);
    expect(messages[2].media[0].ref).toBe('media-2');
  });

  it('survives a malformed payload', () => {
    expect(channel.parseWebhook({ rawBody: 'not json', params: {} })).toEqual([]);
  });
});
