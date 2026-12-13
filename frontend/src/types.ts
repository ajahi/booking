export type Event = { id: number; name: string; startsAt: string };

export type Tier = {
  id: number; name: string; priceCents: number; capacity: number;
  remaining: number; held: number;
  takenSeats: number[]; heldSeats: number[]; // exact seat numbers, so the hall shows real seats
};

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';

export type Booking = {
  id: string; status: BookingStatus; totalCents: number; expiresAt: string;
  items: { tierId: number; quantity: number; unitPriceCents: number }[];
};
