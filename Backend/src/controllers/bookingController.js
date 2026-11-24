import { getBooking, listBookings } from "../services/bookingService.js";
import { AppError } from "../utils/apperror.js";

export const listBookingsController = bookingRead(listBookings);
export const getBookingController = bookingRead(getBooking);

function bookingRead(read) {
  return async (req, res) => {
    try {
      return res.status(200).json(await read({
        userId: req.user.id,
        role: req.user.role,
        bookingId: req.params.bookingId,
        query: req.query,
      }));
    } catch (error) {
      if (error instanceof AppError) return res.status(error.status).json({ message: error.message });
      console.error("Booking read failed", { code: /^P[0-9]{4}$/.test(error?.code) ? error.code : undefined });
      return res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  };
}
