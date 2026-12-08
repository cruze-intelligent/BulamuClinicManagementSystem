import { describe, expect, it, vi } from 'vitest';
import {
  getAccessToken, registerIpnUrl, submitOrderRequest, getTransactionStatus, getPesapalBaseUrl, describePesapalError,
} from '../src/services/pesapal.service';

describe('describePesapalError', () => {
  it('extracts the message, code and type from Pesapal\'s nested error shape', () => {
    const text = describePesapalError({ error: { error_type: 'invalid_request', code: 'invalid_notification_id', message: 'Notification id not found' }, status: '500' });
    expect(text).toContain('Notification id not found');
    expect(text).toContain('invalid_notification_id');
    expect(text).toContain('invalid_request');
  });

  it('handles a plain string error and a top-level message', () => {
    expect(describePesapalError({ error: 'Invalid currency' })).toBe('Invalid currency');
    expect(describePesapalError({ message: 'Service unavailable' })).toBe('Service unavailable');
  });

  it('says so plainly when Pesapal returned nothing useful', () => {
    expect(describePesapalError(undefined)).toBe('no details were returned');
    expect(describePesapalError({})).toBe('no details were returned');
  });
});

describe('getPesapalBaseUrl', () => {
  it('uses the sandbox host by default', () => {
    expect(getPesapalBaseUrl('sandbox')).toBe('https://cybqa.pesapal.com/pesapalv3');
  });

  it('uses the live host when explicitly set to live', () => {
    expect(getPesapalBaseUrl('live')).toBe('https://pay.pesapal.com/v3');
  });
});

describe('getAccessToken', () => {
  it('requests a token and returns it on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ token: 'abc123' }) });

    const result = await getAccessToken({ consumerKey: 'key', consumerSecret: 'secret' }, fetchMock, 'https://sandbox.example');

    expect(result.success).toBe(true);
    expect(result.token).toBe('abc123');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://sandbox.example/api/Auth/RequestToken',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('surfaces a failure without throwing', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'invalid_client' }) });
    const result = await getAccessToken({ consumerKey: 'bad', consumerSecret: 'bad' }, fetchMock, 'https://sandbox.example');
    expect(result.success).toBe(false);
  });
});

describe('registerIpnUrl', () => {
  it('registers the IPN url and returns its id', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ipn_id: 'ipn-1' }) });
    const result = await registerIpnUrl('token', 'https://api.bulamu.site/billing/pesapal/ipn', fetchMock, 'https://sandbox.example');
    expect(result.success).toBe(true);
    expect(result.ipnId).toBe('ipn-1');
  });
});

describe('submitOrderRequest', () => {
  const order = {
    id: 'merchant-ref-1', amount: 100000, currency: 'UGX', description: 'Bulamu subscription',
    callbackUrl: 'https://bulamu.site/billing/callback/', notificationId: 'ipn-1',
    billing: { emailAddress: 'admin@clinic.ug', firstName: 'Jane', lastName: 'Doe' },
  };

  it('submits an order and returns the tracking id and redirect url', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ order_tracking_id: 'track-1', redirect_url: 'https://pay.pesapal.com/checkout/track-1' }),
    });

    const result = await submitOrderRequest(
      'token',
      order,
      fetchMock,
      'https://sandbox.example'
    );

    expect(result).toEqual({ success: true, orderTrackingId: 'track-1', redirectUrl: 'https://pay.pesapal.com/checkout/track-1' });
  });

  it.each([undefined, 'https://not-pesapal.example/checkout', 'http://pay.pesapal.com/checkout'])(
    'does not report checkout success with an unusable link (%s)',
    async (redirect_url) => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true, status: 200, json: async () => ({ order_tracking_id: 'track-1', redirect_url }),
      });
      const result = await submitOrderRequest('token', order, fetchMock);
      expect(result).toMatchObject({ success: false, httpStatus: 200, missingCheckoutLink: true });
    },
  );

  it('preserves the provider rejection returned with HTTP 200', async () => {
    const body = { status: '500', error: { code: 'invalid_notification_id', message: 'Notification id not found' } };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });
    const result = await submitOrderRequest('token', order, fetchMock);
    expect(result).toEqual({ success: false, error: body, httpStatus: 200, missingCheckoutLink: false });
  });
});

describe('getTransactionStatus', () => {
  it('parses a completed transaction status', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({
        status_code: 1, payment_status_description: 'Completed',
        merchant_reference: 'merchant-ref-1', amount: 100000, currency: 'UGX',
      }),
    });

    const result = await getTransactionStatus('token', 'track-1', fetchMock, 'https://sandbox.example');
    expect(result.success).toBe(true);
    expect(result.status?.statusCode).toBe(1);
    expect(result.status?.paymentStatusDescription).toBe('Completed');
  });
});
