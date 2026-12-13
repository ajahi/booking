export type Event = { id: number; name: string; startsAt: string };

export type Tier = {
  id: number; name: string; priceCents: number; capacity: number;
  remaining: number; held: number;
  takenSeats: number[]; heldSeats: number[]; // exact seat numbers, so the hall shows real seats
  rowSizes: number[]; // seats per row, front to back: the hall layout comes from the server
  labels: string[]; // position of every seat, e.g. "C7"
};

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';

export type Booking = {
  id: string; status: BookingStatus; totalCents: number; expiresAt: string;
  items: { tierId: number; quantity: number; unitPriceCents: number }[];
};

export type Ticket = {
  bookingId: string;
  event: { id: number; name: string; startsAt: string };
  tickets: { tier: string; label: string; seatNo: number; priceCents: number }[];
  payment: { status: string; method: string; totalCents: number; paidAt: string };
};
