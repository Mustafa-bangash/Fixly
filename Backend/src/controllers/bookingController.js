import { providerEarnings } from "../services/providerEarningsService.js";
export const readProviderEarnings = bookingOperation(providerEarnings);
import { cashPayment } from "../services/cashPaymentService.js";
import { confirmCompletion, raiseCompletionConcern } from "../services/serviceCompletionService.js";
import { decideIdentity, getBooking, listBookings, markArrival, startBooking, startJourney } from "../services/bookingService.js";
import { clearBookingRoute } from "../services/bookingRouting.js";
import { AppError } from "../utils/apperror.js";

export const readCashPayment = bookingOperation(cashPayment);
export const changeCashPayment = bookingOperation(args => cashPayment(args, true), req => {
  if (!req.is("application/json")) throw new AppError("Expected a JSON payment action.", 400);
  return req.body;
});
export const listBookingsController = bookingOperation(listBookings);
export const getBookingController = bookingOperation(getBooking);
export const startBookingController = bookingOperation(startBooking, emptyJsonBody("Start Job"));
export const startJourneyController = bookingOperation(startJourney, emptyJsonBody("Start Journey"));

export const markArrivalController = bookingOperation(markArrival, emptyJsonBody("Arrival"));
export const decideIdentityController = bookingOperation(decideIdentity, req => {
  if (!req.is("application/json")) throw new AppError("Expected a JSON identity decision.", 400);
  return req.body;
});

export const confirmCompletionController = bookingOperation(confirmCompletion, emptyJsonBody("Confirm Completion"));
export const raiseCompletionConcernController = bookingOperation(raiseCompletionConcern, req => {
  if (!req.is("application/json")) throw new AppError("Expected a JSON concern.", 400);
  return req.body;
});

function emptyJsonBody(action) {
  return req => {
    const hasPayload = req.get("transfer-encoding") || Number(req.get("content-length")) > 0;
    if (hasPayload && !req.is("application/json")) {
      throw new AppError(`${action} requires an empty JSON body or no body.`, 400);
    }
    return req.body;
  };
}

function bookingOperation(operation, getInput) {
  return async (req, res) => {
    try {
      const result = await operation({
        userId: req.user.id,
        role: req.user.role,
        tokenVersion: req.authSession?.tokenVersion,
        expiresAt: req.authSession?.expiresAt,
        bookingId: req.params.bookingId,
        query: req.query,
        session: req.authSession,
        input: getInput?.(req),
      });
      if (operation === markArrival && !result.replayed) {
        clearBookingRoute(req.params.bookingId);
        void req.app.locals.publishBookingLocation?.(req.params.bookingId, true)?.catch(() => {});
      }
      if (getInput && !result.replayed) {
        void req.app.locals.publishBookingJourney?.(req.params.bookingId)?.catch(() => {});
      }
      return res.status(200).json(result);
    } catch (error) {
      if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
      console.error("Booking operation failed", { code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined });
      return res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  };
}
