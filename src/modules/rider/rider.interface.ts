import { ObjectId } from 'mongodb';

export interface Rider {
  _id?: ObjectId;
  name: string;
  email: string;
  phone: string;
  photoURL?: string;
  district?: string;
  region?: string;
  status: 'pending' | 'approved' | 'rejected';

  // Rider Metrics
  average_rating?: number;
  total_delivered?: number;
  is_available?: boolean;

  // Vehicle Details
  vehicleType?: 'bike' | 'car' | 'mini_pickup' | 'large_pickup';
  vehicleNumber?: string;
  drivingLicense?: string;
  assignment_version?: number;
}

export interface Cashout {
  _id?: ObjectId;
  parcel_id?: ObjectId;
  rider_email: string;
  rider_name?: string;
  amount: number;
  status: 'initializing' | 'pending' | 'approved' | 'rejected' | 'aborted';
  idempotency_key?: string;
  reservation_token?: string;
  reservation_expires_at?: Date | null;
  requested_at: string;
  processed_at?: string;
  processed_by?: string;
}
