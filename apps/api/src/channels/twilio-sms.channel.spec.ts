import { createHmac } from 'node:crypto';
import { TwilioSmsChannel } from './twilio-sms.channel.js';

const AUTH_TOKEN = 'test-auth-token';
const URL = 'https://api.example.com/api/webhooks/twilio/sms';

function sign(token: string, url: string, params: Record<string, string>): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => `${acc}${key}${params[key]}`, url);
  return createHmac('sha1', token).update(payload).digest('base64');
}

describe('TwilioSmsChannel', () => {
  let channel: TwilioSmsChannel;

  beforeEach(() => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC11111111111111111111111111111111');
    vi.stubEnv('TWILIO_AUTH_TOKEN', AUTH_TOKEN);
    vi.stubEnv('TWILIO_FROM_NUMBER', '+15550000000');
    channel = new TwilioSmsChannel();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports itself configured when all settings exist', () => {
    expect(channel.configured).toBe(true);
  });

  it('accepts a signature over the url and sorted parameters', () => {
    const params = { From: '+15550001111', To: '+15550000000', Body: '480 home depot', MessageSid: 'SM1' };
    const signature = sign(AUTH_TOKEN, URL, params);

    expect(
      channel.verifyWebhook({
        headers: { 'x-twilio-signature': signature },
        url: URL,
        rawBody: '',
        params,
      }),
    ).toBe(true);
  });

  it('rejects a tampered body', () => {
    const params = { From: '+15550001111', Body: '480 home depot', MessageSid: 'SM1' };
    const signature = sign(AUTH_TOKEN, URL, params);

    expect(
      channel.verifyWebhook({
        headers: { 'x-twilio-signature': signature },
        url: URL,
        rawBody: '',
        params: { ...params, Body: '99999 home depot' },
      }),
    ).toBe(false);
  });

  it('rejects a missing or malformed signature header', () => {
    expect(
      channel.verifyWebhook({ headers: {}, url: URL, rawBody: '', params: { From: 'x' } }),
    ).toBe(false);
    expect(
      channel.verifyWebhook({
        headers: { 'x-twilio-signature': 'short' },
        url: URL,
        rawBody: '',
        params: { From: 'x' },
      }),
    ).toBe(false);
  });

  it('parses an MMS with two media items', () => {
    const messages = channel.parseWebhook({
      rawBody: '',
      params: {
        MessageSid: 'SM2',
        From: '+15550001111',
        To: '+15550000000',
        Body: '',
        NumMedia: '2',
        MediaUrl0: 'https://api.twilio.com/media/1',
        MediaContentType0: 'image/jpeg',
        MediaUrl1: 'https://api.twilio.com/media/2',
        MediaContentType1: 'image/png',
      },
    });

    expect(messages).toHaveLength(1);
    expect(messages[0].channel).toBe('sms');
    expect(messages[0].externalId).toBe('SM2');
    expect(messages[0].media).toEqual([
      { ref: 'https://api.twilio.com/media/1', contentType: 'image/jpeg' },
      { ref: 'https://api.twilio.com/media/2', contentType: 'image/png' },
    ]);
  });

  it('ignores delivery status callbacks', () => {
    const messages = channel.parseWebhook({
      rawBody: '',
      params: { MessageSid: 'SM3', MessageStatus: 'delivered' },
    });
    expect(messages).toEqual([]);
  });
});
