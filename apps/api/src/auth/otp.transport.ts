import { Injectable, Logger } from '@nestjs/common';

/**
 * How a one-time code reaches the customer.
 *
 * Swapping SMS providers must be a one-adapter change, so the OTP service only
 * ever talks to this interface.
 */
export abstract class OtpTransport {
  abstract send(phone: string, code: string): Promise<void>;
}

/**
 * Development transport: writes the code to the log instead of sending an SMS.
 * The environment schema rejects OTP_TRANSPORT=dev in production, so this can
 * never be selected on a live deployment.
 */
@Injectable()
export class DevOtpTransport extends OtpTransport {
  private readonly logger = new Logger(DevOtpTransport.name);

  send(phone: string, code: string): Promise<void> {
    this.logger.warn(`[dev-otp] ${phone} -> ${code}`);
    return Promise.resolve();
  }
}
