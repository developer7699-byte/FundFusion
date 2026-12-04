import { Logger } from '@nestjs/common';
import verifyUPI from 'validate-upi-id';
import { PaymentMethodService } from './payment-method.service';

jest.mock('validate-upi-id', () => jest.fn());

const lookup = verifyUPI as unknown as jest.Mock;
// validateUpi touches neither the database nor the audit log.
const service = new PaymentMethodService(null as never, null as never);

beforeEach(() => {
  lookup.mockReset();
  const { logger } = service as unknown as { logger: Logger };
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

describe('PaymentMethodService.validateUpi', () => {
  it('returns invalid for a malformed VPA without calling the lookup', async () => {
    await expect(service.validateUpi('not-a-vpa')).resolves.toEqual({
      valid: false,
      holderName: null,
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('maps a valid lookup to valid + holder name', async () => {
    lookup.mockResolvedValue({
      payeeAccountName: 'Aarav Sharma',
      vpa: 'aarav@okhdfcbank',
      vpaValid: true,
    });
    await expect(service.validateUpi('aarav@okhdfcbank')).resolves.toEqual({
      valid: true,
      holderName: 'Aarav Sharma',
    });
    expect(lookup).toHaveBeenCalledWith('aarav@okhdfcbank');
  });

  it('maps an invalid lookup to valid:false', async () => {
    lookup.mockResolvedValue({
      vpa: 'nobody@okhdfcbank',
      vpaValid: false,
      errorMessage: 'Invalid UPI ID!',
    });
    await expect(service.validateUpi('nobody@okhdfcbank')).resolves.toEqual({
      valid: false,
      holderName: null,
    });
  });

  it('degrades to unavailable when the lookup throws', async () => {
    lookup.mockRejectedValue(new Error('network down'));
    await expect(service.validateUpi('aarav@okhdfcbank')).resolves.toEqual({
      valid: false,
      holderName: null,
      unavailable: true,
    });
  });

  it('degrades to unavailable on an odd response shape', async () => {
    lookup.mockResolvedValue('UPI ID cannot be null or empty');
    await expect(service.validateUpi('aarav@okhdfcbank')).resolves.toEqual({
      valid: false,
      holderName: null,
      unavailable: true,
    });
  });

  it('degrades to unavailable on timeout', async () => {
    jest.useFakeTimers();
    try {
      lookup.mockReturnValue(new Promise(() => undefined));
      const p = service.validateUpi('aarav@okhdfcbank');
      await jest.advanceTimersByTimeAsync(5001);
      await expect(p).resolves.toEqual({
        valid: false,
        holderName: null,
        unavailable: true,
      });
    } finally {
      jest.useRealTimers();
    }
  });
});
