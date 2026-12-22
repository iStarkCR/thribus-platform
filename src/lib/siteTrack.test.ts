import { describe, expect, it } from 'vitest';
import { cleanText, deviceOf, isBot, parseEvents, siteDomain, sourceOf } from '../../supabase/functions/site-track/normalize';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0 Safari/537.36';
const D = 'exemplo.com';

describe('siteDomain', () => {
  it('aceita só origem https e tira o www', () => {
    expect(siteDomain('https://www.exemplo.com')).toBe(D);
    expect(siteDomain('https://EXEMPLO.com')).toBe(D);
    for (const o of [null, 'null', 'http://exemplo.com', 'https://exemplo.com:8080', 'http://127.0.0.1:8791']) {
      expect(siteDomain(o)).toBeNull();
    }
  });
});

describe('navegador', () => {
  it('separa celular, tablet e computador', () => {
    expect(deviceOf(IPHONE)).toBe('celular');
    expect(deviceOf(ANDROID)).toBe('celular');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 14; SM-X200) Chrome/143.0 Safari/537.36')).toBe('tablet');
    expect(deviceOf(MAC)).toBe('computador');
  });

  it('ignora robô, prévia de link e chamada sem navegador', () => {
    for (const ua of ['', 'Googlebot/2.1', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'curl/8.4', `${MAC} HeadlessChrome/143`]) {
      expect(isBot(ua)).toBe(true);
    }
    for (const ua of [IPHONE, ANDROID, MAC]) expect(isBot(ua)).toBe(false);
  });
});

describe('sourceOf', () => {
  const src = (raw: Parameters<typeof sourceOf>[0], ua = MAC) => sourceOf(raw, ua, D);

  it('reconhece a origem pelo site anterior', () => {
    expect(src({ ref: 'www.google.com.br' })).toBe('google');
    expect(src({ ref: 'l.instagram.com' })).toBe('instagram');
    expect(src({ ref: 'lm.facebook.com' })).toBe('facebook');
    expect(src({ ref: 'blog.com' })).toBe('outros');
    expect(src({})).toBe('direto');
    expect(src({ ref: 'painel.exemplo.com' })).toBe('direto');
  });

  it('não confunde domínio parecido', () => {
    expect(src({ ref: 'notinstagram.com' })).toBe('outros');
    expect(src({ ref: 'instagram.com.golpe.net' })).toBe('outros');
  });

  it('usa o app quando ele esconde a origem', () => {
    expect(src({}, `${IPHONE} Instagram 350.0`)).toBe('instagram');
    expect(src({}, `${ANDROID} [FBAN/EMA;FBAV/440]`)).toBe('facebook');
  });

  it('só chama de anúncio com gclid ou utm_medium pago', () => {
    expect(src({ ref: 'www.google.com', gclid: true })).toBe('google_ads');
    expect(src({ utmSource: 'instagram', utmMedium: 'paid' })).toBe('instagram_ads');
    expect(src({ utmSource: 'ig', utmMedium: 'social' })).toBe('instagram');
    expect(src({ utmSource: 'panfleto' })).toBe('outros');
  });
});

describe('parseEvents', () => {
  it('guarda perfil e necessidade só onde fazem sentido', () => {
    const out = parseEvents({ events: ['click', 'lead'], path: '/', profile: 'Sou autônomo', need: 'Compra de materiais' }, IPHONE, D);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ event: 'click', profile: 'Sou autônomo', need: 'Compra de materiais', device: 'celular' });
    expect(out[1]).toMatchObject({ event: 'lead', profile: '', need: '' });
  });

  it('descarta corpo inválido, evento desconhecido e repetido', () => {
    expect(parseEvents(null, MAC, D)).toEqual([]);
    expect(parseEvents({ events: ['visit'], path: 'https://x.com' }, MAC, D)).toEqual([]);
    expect(parseEvents({ events: 'visit', path: '/' }, MAC, D)).toEqual([]);
    expect(parseEvents({ events: ['visit', 'visit', 'drop', 3], path: '/' }, MAC, D)).toHaveLength(1);
  });

  it('limpa e corta texto livre', () => {
    expect(cleanText('  a\n<b>  c ', 40)).toBe('a b c');
    expect(cleanText('x'.repeat(100), 60)).toHaveLength(60);
    expect(cleanText({}, 10)).toBe('');
  });
});
