import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { LOCATION_HISTORY_RETENTION_DAYS } from '@jack/contracts';

import { LegalController } from '../legal.controller';
import { PRIVACY_POLICY_HTML } from '../privacy-policy';

function fakeResponse() {
  const send = vi.fn();
  const type = vi.fn().mockReturnValue({ send });
  return { response: { type } as unknown as Response, type, send };
}

describe('LegalController', () => {
  it('sends the policy as HTML', () => {
    const { response, type, send } = fakeResponse();

    new LegalController().privacy(response);

    // `type('html')` and not a hand-set Content-Type, because this one appends
    // the charset. An Arabic page served as latin-1 is unreadable.
    expect(type).toHaveBeenCalledWith('html');
    expect(send).toHaveBeenCalledWith(PRIVACY_POLICY_HTML);
  });
});

describe('the policy document', () => {
  it('states the retention window the sweep actually enforces', () => {
    // The point of interpolating the constant. If someone widens the window in
    // tracking-rules.ts, this fails rather than leaving a published promise of
    // seven days in front of a database that keeps thirty.
    expect(PRIVACY_POLICY_HTML).toContain(`${LOCATION_HISTORY_RETENTION_DAYS} أيام`);
    expect(PRIVACY_POLICY_HTML).not.toContain('سبعة أيام');
  });

  it('renders right-to-left Arabic', () => {
    // A reviewer in California opens this page. Dropping either attribute
    // leaves it readable but visibly broken, which is its own kind of answer
    // about how much care went into the app.
    expect(PRIVACY_POLICY_HTML).toContain('<html lang="ar" dir="rtl">');
    expect(PRIVACY_POLICY_HTML).toContain('<meta charset="utf-8" />');
  });

  it('fetches nothing from anywhere', () => {
    // A privacy policy that phones out to a CDN to render is contradicting
    // itself in the act of being read. It also has to survive helmet's default
    // CSP, which permits the inline <style> here and blocks inline <script>.
    expect(PRIVACY_POLICY_HTML).not.toMatch(/<script/i);
    expect(PRIVACY_POLICY_HTML).not.toMatch(/\s(?:src|srcset)=/i);
    // mailto: is the one allowed href scheme - it starts no request.
    const hrefs = [...PRIVACY_POLICY_HTML.matchAll(/href="([^"]*)"/g)].map(
      (match) => match[1] ?? '',
    );
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.every((href) => href.startsWith('mailto:'))).toBe(true);
  });

  it('documents the in-app deletion path rather than an email request', () => {
    // App Store Guideline 5.1.1(v) asks for deletion inside the app, and a
    // reviewer checks the policy for where it is. Naming the screen is also the
    // thing that breaks visibly if the button is ever moved or removed.
    expect(PRIVACY_POLICY_HTML).toContain('حذف الحساب');
    expect(PRIVACY_POLICY_HTML).toContain('حسابي &rarr; حذف الحساب');
  });

  it('carries a contact address, which is how a right gets exercised', () => {
    // Saudi PDPL gives the reader rights to access, correction and erasure.
    // Listing them without a way to ask is a page that grants nothing.
    expect(PRIVACY_POLICY_HTML).toMatch(/href="mailto:[^"]+@[^"]+"/);
  });
});
