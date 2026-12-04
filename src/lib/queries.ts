// React Query hooks over the RideOps backend. These replace the mock store as
// the data source for real-data pages.
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, tokenStore } from "@/lib/api";
import { getPoint, DROP } from "@/lib/geo";
import { normalizeMobile } from "@/components/PhoneInput";
import { offersPollInterval, useDriverSocketState, useDriverPoll } from "@/lib/driverSocketState";

// ─── Analytics ────────────────────────────────────────────────────────────────

export interface AnalyticsOverview {
  totalRides: number;
  activeDrivers: number;
  totalVendors: number;
  totalRevenue: number;
  ridesByStatus: Record<string, number>;
}

export function useAnalyticsOverview() {
  return useQuery({
    queryKey: ["analytics", "overview"],
    queryFn: () => api<AnalyticsOverview>("/analytics/overview"),
    refetchInterval: 15_000,
  });
}

export interface RideAnalytics {
  byStatus: Record<string, number>;
  byType: Record<string, number>;
  totalRevenue: number;
  averagePrice: number;
  completedCount: number;
}

export function useRideAnalytics() {
  return useQuery({
    queryKey: ["analytics", "rides"],
    queryFn: () => api<RideAnalytics>("/analytics/rides"),
    refetchInterval: 30_000,
  });
}

// ─── Payouts ─────────────────────────────────────────────────────────────────

export interface PayoutRow {
  id: string;
  vendorId: string;
  period: string;
  amount: number;
  ratePerRide?: number | null;
  fileUrl?: string | null;
  rideCount?: number;
  status: "pending" | "paid";
  paidAt: string | null;
  createdAt: string;
  vendor?: { name: string };
}

export function usePayouts() {
  return useQuery({
    queryKey: ["payouts"],
    queryFn: () => api<{ payouts: PayoutRow[]; total: number }>("/payouts"),
  });
}

export interface VendorStats {
  vendorId: string;
  vendorName: string;
  totalDrivers: number;
  activeDrivers: number;
  totalRides: number;
  completedRides: number;
  totalRevenue: number;
  pendingPayoutAmount: number;
}

export interface SupervisorOffice {
  org: string | null;
  phone: string | null;
  officeLat: number | null;
  officeLng: number | null;
  officeAddress: string | null;
  facility: string | null;
}

export interface OfficeLocationRow {
  id: string;
  supervisorId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  isDefault: boolean;
  gracePeriodSecs: number;
  createdAt: string;
}

export function useSupervisorOffice() {
  return useQuery({ queryKey: ["supervisorOffice"], queryFn: () => api<SupervisorOffice>("/supervisor/office") });
}

export function useSetSupervisorPhone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (phone: string) => api("/supervisor/phone", { method: "PATCH", body: JSON.stringify({ phone }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["supervisorOffice"] }),
  });
}

export function useSetFacility() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (facility: string) => api("/supervisor/facility", { method: "PATCH", body: JSON.stringify({ facility }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["supervisorOffice"] }),
  });
}

export function useSetSupervisorOffice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { lat: number; lng: number; address: string }) =>
      api("/supervisor/office", { method: "PATCH", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["supervisorOffice"] }),
  });
}

// ─── Multiple office locations ────────────────────────────────────────────────

export function useOfficeLocations() {
  return useQuery({
    queryKey: ["officeLocations"],
    queryFn: () => api<{ offices: OfficeLocationRow[] }>("/supervisor/offices"),
  });
}

export function useCreateOfficeLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { name: string; address: string; lat: number; lng: number; isDefault?: boolean; gracePeriodSecs?: number }) =>
      api<OfficeLocationRow>("/supervisor/offices", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["officeLocations"] });
      qc.invalidateQueries({ queryKey: ["supervisorOffice"] });
    },
  });
}

export function useUpdateOfficeLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: Partial<OfficeLocationRow> & { id: string }) =>
      api<OfficeLocationRow>(`/supervisor/offices/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["officeLocations"] });
      qc.invalidateQueries({ queryKey: ["supervisorOffice"] });
    },
  });
}

export function useDeleteOfficeLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/supervisor/offices/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["officeLocations"] });
      qc.invalidateQueries({ queryKey: ["supervisorOffice"] });
    },
  });
}

// ─── Route Templates ──────────────────────────────────────────────────────────

export interface RouteTemplateRow {
  id: string;
  supervisorId: string;
  name: string;
  rideType: "login" | "logout";
  vehicleType?: string | null;
  officeLocationId?: string | null;
  orderedEmployeeIds: string[];
  createdAt: string;
  lastUsedAt?: string | null;
  officeLocation?: { name: string; address: string; lat: number; lng: number } | null;
}

export function useRouteTemplates() {
  return useQuery({
    queryKey: ["routeTemplates"],
    queryFn: () => api<{ templates: RouteTemplateRow[] }>("/supervisor/route-templates"),
  });
}

export function useCreateRouteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: {
      name: string;
      rideType: "login" | "logout";
      vehicleType?: string;
      officeLocationId?: string;
      orderedEmployeeIds: string[];
    }) => api<RouteTemplateRow>("/supervisor/route-templates", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["routeTemplates"] }),
  });
}

export function useUpdateRouteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: Partial<RouteTemplateRow> & { id: string; markUsed?: boolean }) =>
      api<RouteTemplateRow>(`/supervisor/route-templates/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["routeTemplates"] }),
  });
}

export function useDeleteRouteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/supervisor/route-templates/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["routeTemplates"] }),
  });
}

export function useVendorStats(vendorId: string | null) {
  return useQuery({
    queryKey: ["vendorStats", vendorId],
    queryFn: () => api<VendorStats>(`/vendors/${vendorId}/stats`),
    enabled: !!vendorId,
  });
}

export function useCreatePayout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { vendorId: string; period: string; ratePerRide: number }) =>
      api<PayoutRow>("/payouts", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payouts"] }),
  });
}

// Admin manually attaches an invoice/proof file to an existing payout (in the table).
export function useAttachPayoutFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => {
      const fd = new FormData();
      fd.append("file", file);
      return api<PayoutRow>(`/payouts/${id}/file`, { method: "PATCH", body: fd });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payouts"] }),
  });
}

// Period-scoped completed-ride count for a vendor (drives payout auto-calc).
export function useVendorRideCount(vendorId: string | null, period: string) {
  return useQuery({
    queryKey: ["vendorRideCount", vendorId, period],
    queryFn: () => api<{ rides: number }>(`/payouts/ride-count?vendorId=${vendorId}&period=${period}`),
    enabled: !!vendorId && /^\d{4}-\d{2}$/.test(period),
  });
}

export function useMarkPayoutPaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/payouts/${id}/status`, { method: "PATCH" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payouts"] }),
  });
}

// ─── Safety incidents ────────────────────────────────────────────────────────

export interface IncidentRow {
  id: string;
  rideId: string;
  reportedBy: string;
  description: string;
  status: "open" | "investigating" | "resolved" | "closed";
  createdAt: string;
}

export function useIncidents() {
  return useQuery({
    queryKey: ["incidents"],
    queryFn: () => api<{ incidents: IncidentRow[]; total: number }>("/safety/incidents"),
  });
}

export function useUpdateIncidentStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: IncidentRow["status"] }) =>
      api(`/safety/incidents/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["incidents"] }),
  });
}

// ─── Rides ──────────────────────────────────────────────────────────────────

export type RideStatus =
  | "pending"
  | "broadcasting"
  | "assigned"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired"
  | "scheduled";

export interface RideRow {
  id: string;
  type: "login" | "logout" | "scheduled" | "airport";
  status: RideStatus;
  pickupAddress: string;
  dropAddress: string;
  // ── Airport rides (type === "airport") ──
  airportDirection?: "to_airport" | "from_airport" | null;
  airportTerminal?: "T1" | "T2" | null;
  paxName?: string | null;
  paxPhone?: string | null;
  flightNumber?: string | null;
  airportPickupAt?: string | null;
  airportDropAt?: string | null;
  price: number | null;
  totalAmount?: number | null;
  isAc?: boolean;
  vehicleType?: string | null;
  escortRequired?: boolean;
  escortCharge?: number | null;
  escortName?: string | null;
  paymentStatus?: string | null;
  paymentRef?: string | null;          // last 4 of UTR (set by supervisor)
  paidAt?: string | null;
  paymentReceivedAt?: string | null;   // driver confirmed receipt
  queuedBehindRideId?: string | null;  // set while this ride is the driver's queued next ride
  distanceKm: number | null;
  paxCount: number;
  capacity: number;
  createdAt: string;
  scheduledFor: string | null;
  broadcastExpiresAt?: string | null;
  /** Planned departure / employee login time (ISO) — shown on the offer card. */
  plannedStartTime?: string | null;
  /** First stop's supervisor-set pickup time (HH:MM) — shown on the offer card. */
  firstPickupTime?: string | null;
  /**
   * Real moment of the first pickup (ISO), for scheduled rides. `scheduledFor` is
   * the login / shift time, which can be hours later. The driver app unlocks a
   * claimed ride 45 minutes before THIS.
   */
  pickupAt?: string | null;
  claimedAt?: string | null;
  driverId: string | null;
  vendorId: string | null;
  /** Extracted from PostGIS drop_point — present on GET /rides/:id responses */
  dropLat?: number | null;
  dropLng?: number | null;
  /** Extracted from PostGIS pickup_point — present on GET /rides/:id and /driver/offers */
  pickupLat?: number | null;
  pickupLng?: number | null;
  supervisor?: { fullName: string; email: string };
  driver?: { fullName: string; phone: string } | null;
  rideEmployees?: { employee: { id: string; name: string; empId: string } }[];
}

export interface CreateRidePayload {
  type: "login" | "logout" | "scheduled";
  pickupPoint: { lat: number; lng: number };
  dropPoint: { lat: number; lng: number };
  pickupAddress: string;
  dropAddress: string;
  employeeIds: string[];
  scheduledFor?: string;
  capacity?: number;
  distanceKm?: number;
  vehicleType?: "hatchback" | "sedan" | "suv";
  /** AC flat surcharge option (₹100 added server-side). */
  isAc?: boolean;
  /** Manual fare top-up the supervisor picks at booking time — one of FARE_ADJUSTMENT_OPTIONS. */
  fareAdjustment?: number;
  /** Estimated road toll (₹) from the route preview — echoed back; backend clamps it. */
  tollCharge?: number;
  scheduled?: boolean;
  /** Per-employee expected pickup times — empId → HH:MM */
  scheduledPickupTimes?: Record<string, string>;
  /** Planned departure time (ISO) — stored for OTD reporting */
  plannedStartTime?: string;
  /** Women's safety escort */
  escortRequired?: boolean;
  escortName?: string | null;
}

export interface VehicleOption {
  type: "hatchback" | "sedan" | "suv";
  allowed: boolean;
  availableCount: number;
}

export function useVehicleOptions(lat?: number, lng?: number, pax?: number) {
  return useQuery({
    queryKey: ["vehicle-options", lat, lng, pax],
    queryFn: () => api<{ options: VehicleOption[] }>(`/rides/vehicle-options?lat=${lat}&lng=${lng}&pax=${pax}`),
    enabled: lat != null && lng != null && !!pax,
    refetchInterval: 15_000,
  });
}

export function useCreateRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateRidePayload) =>
      api<{ ride: { id: string; status: string }; nearbyCount: number }>("/rides", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

// ─── Routing (Google Routes API, server-proxied) ───────────────────────────

export interface OptimizeRouteStopInput {
  empId: string;
  lat: number;
  lng: number;
}

export interface OptimizedStop extends OptimizeRouteStopInput {
  seq: number;
}

export interface RouteLeg {
  /** Real driving distance for the leg reaching this stop, in km. */
  distanceKm: number;
  /** Traffic-aware duration for the leg reaching this stop, in minutes. */
  durationMin: number;
}

export interface OptimizeRouteResult {
  stops: OptimizedStop[];
  totalDistanceKm: number;
  etaMin: number;
  encodedPolyline: string | null;
  /** Per-leg real driving distance/duration, one entry per stop in final order. */
  legs: RouteLeg[];
  /** Drive into the office (login only; null for logout). */
  officeLeg: RouteLeg | null;
  /** Estimated total toll for the route in whole rupees; null if none/unknown. */
  tollInr: number | null;
}

/**
 * Orders the given stops for efficiency via the backend (Google Routes API —
 * real driving distance + traffic-aware ETA, not straight-line Haversine).
 * No gender/safety logic — see escortPolicy.ts for the safety check, which
 * runs separately against whatever the final order ends up being.
 */
export function useOptimizeRoute() {
  return useMutation({
    mutationFn: (payload: { type: "login" | "logout"; office: { lat: number; lng: number }; stops: OptimizeRouteStopInput[]; optimize?: boolean }) =>
      api<OptimizeRouteResult>("/routing/optimize", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export interface ComputeRouteResult {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string | null;
  legs: Array<{ distanceMeters: number; durationSeconds: number }>;
  /** Estimated road toll (₹) for the route; null if none/unknown. */
  tollInr: number | null;
}

/**
 * Real driving distance/duration for a FIXED sequence of stops (never
 * reordered) — e.g. driver's current GPS -> remaining pax stops -> office,
 * for live ride tracking. Returns a per-leg breakdown.
 */
export function useComputeRoute() {
  return useMutation({
    mutationFn: (payload: { origin: { lat: number; lng: number }; destination: { lat: number; lng: number }; intermediates?: { lat: number; lng: number }[] }) =>
      api<ComputeRouteResult>("/routing/route", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export interface RouteMatrixElement {
  originIndex: number;
  destinationIndex: number;
  distanceMeters: number | null;
  durationSeconds: number | null;
  routeExists: boolean;
}

/**
 * Real driving distance + traffic-aware duration for every (origin,
 * destination) pair — e.g. "driver's distance from the next pickup stop".
 * Replaces flat Haversine + assumed-speed ETA guesses.
 */
export function useRouteMatrix() {
  return useMutation({
    mutationFn: (payload: { origins: { lat: number; lng: number }[]; destinations: { lat: number; lng: number }[] }) =>
      api<{ elements: RouteMatrixElement[] }>("/routing/matrix", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
  });
}

export function useCancelRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/rides/${id}/cancel`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

/** Force-cancel a ride regardless of status — used in SOS context only. */
export function useForceCancelRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/rides/${id}/force-cancel`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

export interface SosRebookResult {
  newRideId: string;
  newRideStatus: string;
  nearbyCount: number;
  employeeCount: number;
}

/**
 * Cancel the SOS ride and auto-create a new one for remaining passengers
 * starting from the driver's current GPS. Broadcasts immediately.
 */
export function useSosRebook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) =>
      api<SosRebookResult>(`/issues/${issueId}/sos-rebook`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rides"] });
      qc.invalidateQueries({ queryKey: ["issues"] });
    },
  });
}

export function useRebroadcastRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/rides/${id}/rebroadcast`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

export function useDeleteRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/rides/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

export function useAdvanceRideStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: RideStatus }) =>
      api(`/rides/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rides"] });
      qc.invalidateQueries({ queryKey: ["driver"] });
    },
  });
}

// ─── Driver app ───────────────────────────────────────────────────────────────

export interface DriverProfile {
  id: string;
  fullName: string;
  phone: string;
  altPhone?: string | null;
  status: string;
  kycStatus: string;
  isOnline: boolean;
  rating: number;
  vehicleType?: string | null;
  seats?: number | null;
  rentalOptIn?: boolean;
  // Payable UPI (saved by the driver for direct supervisor payment)
  upiVpa?: string | null;
  upiVpaName?: string | null;
  upiVerified?: boolean;
  // Licence / ID details
  dlNumber?: string | null;
  dlExpiry?: string | null;
  govIdNumber?: string | null;
  vendor?: { name: string; vendorCode?: string };
  vehicle?: { regNo: string; capacity: number | null; fuelType: string | null } | null;
  /** Document types that are verified but have expired. */
  expiredDocTypes?: string[];
  /** File URL of the newest non-rejected Profile Photo document. */
  photoUrl?: string | null;
  /** Joining bonus: granted, waiting for KYC approval, or withheld (repeat account). */
  joiningBonus?: "granted" | "awaiting_kyc" | "not_eligible";
  joiningBonusCredits?: number;
  /** #9: details still to fill in before documents can be uploaded. */
  profileMissing?: ProfileItem[];
  /** #13: verified documents expiring within 30 days (daysLeft <= 0 = expired). */
  expiringDocs?: { type: string; expiry: string; daysLeft: number; renewalPending: boolean }[];
  /** Phase 2 face check (backend/src/services/faceCheck.service.ts). */
  faceCheck?: FaceCheckState;
}

export interface FaceCheckState {
  enabled: boolean;
  /** False until the Profile Photo is verified. */
  required: boolean;
  validUntil: string | null;
  due: boolean;
  consentGiven: boolean;
}

/** True when the driver needs a face check right now (re-checked against the clock). */
export function faceCheckDue(fc: FaceCheckState | undefined, now = Date.now()): boolean {
  if (!fc?.enabled || !fc.required) return false;
  return !fc.validUntil || new Date(fc.validUntil).getTime() <= now;
}

export interface FaceCheckResult {
  passed: boolean;
  reason: string | null;
  message: string | null;
  validUntil: string | null;
}

/** A liveness session for the face check: the id, region, and 15-minute streaming-only credentials. */
export interface LivenessSession {
  sessionId: string;
  region: string;
  credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiration: string };
}

/** Step 1 of the face check: create a live-video session. `consent` is needed the first time. */
export function useStartFaceCheck() {
  return useMutation({
    mutationFn: ({ consent, pre }: { consent: boolean; pre?: Record<string, number | null> | null }) =>
      api<LivenessSession>("/driver/face-check/session", {
        method: "POST",
        // `pre`: what the free on-phone camera check measured (logged to tune it).
        body: JSON.stringify({ consent, ...(pre ? { pre } : {}) }),
      }),
  });
}

/** Step 2: the live video was sent. The server fetches the verdict and matches the Profile Photo. */
export function useCompleteFaceCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      api<FaceCheckResult>("/driver/face-check/complete", { method: "POST", body: JSON.stringify({ sessionId }) }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["driver", "me"] });
      void qc.invalidateQueries({ queryKey: ["driver", "offers"] });
    },
  });
}

export interface FaceCheckRow {
  id: string;
  passed: boolean;
  reason: string | null;
  message: string | null;
  similarity: number | null;
  /** Face Liveness score 0-100 (null for attempts made before it was stored). */
  livenessConfidence?: number | null;
  /** Rekognition's retry hints for a failed live check, e.g. "HIGH_LIGHTING_DETECTED". */
  detail?: string | null;
  selfieUrl: string | null;
  createdAt: string;
}

/** Vendor / admin: a driver's latest face checks. */
export function useDriverFaceChecks(driverId: string | null | undefined) {
  return useQuery({
    queryKey: ["drivers", driverId, "face-checks"],
    queryFn: () => api<{ enabled: boolean; mismatchFlag: { createdAt: string; detail: string | null } | null; checks: FaceCheckRow[] }>(
      `/drivers/${driverId}/face-checks`,
    ),
    enabled: !!driverId,
  });
}

export interface ExpiringDocRow {
  documentId: string;
  driverId: string;
  type: string;
  expiry: string;
  daysLeft: number;
  renewalPending: boolean;
  driver: { id: string; fullName: string; phone: string; vendor?: { name: string } | null } | null;
}

/** Vendor (own drivers) / admin: documents expiring within 30 days or expired (#13). */
export function useExpiringDocs() {
  return useQuery({
    queryKey: ["drivers", "expiring-docs"],
    queryFn: () => api<{ documents: ExpiringDocRow[]; expiredCount: number }>("/drivers/expiring-docs"),
    refetchInterval: 5 * 60_000,
  });
}

export function useDriverMe() {
  return useQuery({ queryKey: ["driver", "me"], queryFn: () => api<DriverProfile>("/driver/me") });
}

export function useSetDriverVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { vehicleType: string; seats: number; fuelType: FuelType; vehicleNo?: string }) =>
      api("/driver/vehicle", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

/** Must match FUEL_TYPES in backend/src/lib/driverProfile.ts. */
export const FUEL_TYPES = ["petrol", "diesel", "cng", "electric"] as const;
export type FuelType = (typeof FUEL_TYPES)[number];
export const FUEL_LABELS: Record<FuelType, string> = { petrol: "Petrol", diesel: "Diesel", cng: "CNG", electric: "Electric" };

/** Profile items the server reports as missing (#9), with display labels. */
export type ProfileItem = "dlNumber" | "dlExpiry" | "aadhaar" | "upiId" | "vehicleNo" | "vehicleType" | "seats" | "fuelType";
export const PROFILE_ITEM_LABELS: Record<ProfileItem, string> = {
  dlNumber: "Driving licence number",
  dlExpiry: "Driving licence expiry date",
  aadhaar: "Aadhaar number",
  upiId: "UPI ID",
  vehicleNo: "Vehicle number",
  vehicleType: "Vehicle type",
  seats: "Seats",
  fuelType: "Fuel type",
};

/** Vendor (own driver) / admin edits a driver's vehicle details (#4). */
export function useSetVendorDriverVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ driverId, ...p }: { driverId: string; vehicleNo?: string; vehicleType?: string; seats?: number; fuelType?: FuelType }) =>
      api(`/drivers/${driverId}/vehicle`, { method: "PATCH", body: JSON.stringify(p) }),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["drivers"] });
      void qc.invalidateQueries({ queryKey: ["driver", v.driverId] });
    },
  });
}

export function useDriverOffers() {
  // New rides arrive instantly over the socket (ride:broadcast) and by push;
  // no timed poll while the socket is up; 8 s while an online driver's socket
  // is down (see driverSocketState.ts). Refetched on reconnect and app focus.
  const socketState = useDriverSocketState();
  return useQuery({
    queryKey: ["driver", "offers"],
    // `offers` is capped server-side (soonest-expiring first); `totalCount`
    // is the uncapped total, used to show "N available" on the Rides tab.
    queryFn: () => api<{ offers: RideRow[]; totalCount: number }>("/driver/offers"),
    // Offline drivers are never offered rides, so don't ask at all.
    enabled: socketState !== "off",
    refetchInterval: offersPollInterval(socketState),
    refetchOnWindowFocus: true,
  });
}

export function useDriverRides() {
  return useQuery({
    queryKey: ["driver", "rides"],
    queryFn: () => api<Paginated<RideRow>>("/driver/rides"),
    // Safety net only: `driver:rides_changed` refetches this instantly.
    // No polling at all while the driver is offline with no work in hand.
    refetchInterval: useDriverPoll(30_000),
  });
}

export function useGoOnline() {
  const qc = useQueryClient();
  return useMutation({
    // acceptedRules: the driver accepted the Rules & Regulations just now (required by the server).
    mutationFn: (body: { lat: number; lng: number; acceptedRules: true }) =>
      api("/driver/online", { method: "POST", body: JSON.stringify(body) }),
    // Flip the online toggle instantly in the cached `me` so it turns green
    // right away instead of only after the refetch settles (which was why it
    // took several hard refreshes to show green).
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["driver", "me"] });
      const prev = qc.getQueryData<DriverProfile>(["driver", "me"]);
      if (prev) qc.setQueryData<DriverProfile>(["driver", "me"], { ...prev, isOnline: true });
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(["driver", "me"], ctx.prev); },
    onSettled: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

/** Driver slides the "I've arrived" confirmation — stamps driver_reporting_time once. */
export function useMarkDriverArrived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) => api<{ ok: boolean; driverReportingTime: string }>(`/rides/${rideId}/arrived`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

/**
 * Driver drops a ride they already accepted (status 'assigned').
 * The ride goes back to broadcasting for other drivers. No penalty.
 */
export function useDriverCancelRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, reason }: { rideId: string; reason: string }) =>
      api<{ rebroadcast: boolean }>(`/rides/${rideId}/driver-cancel`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

/**
 * Driver releases their QUEUED next ride — it returns to broadcasting for other
 * drivers. The driver's current active ride is unaffected. No penalty.
 */
export function useReleaseQueuedRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) =>
      api<{ ok: boolean }>(`/rides/${rideId}/release-queued`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export interface LiveDriver {
  id: string;
  fullName: string;
  vehicleType: string | null;
  status: string;
  isOnline: boolean;
  lat: number;
  lng: number;
}

// Admin live cab map — polls online drivers' current GPS positions.
export function useLiveDriverLocations() {
  return useQuery({
    queryKey: ["liveDriverLocations"],
    queryFn: () => api<{ drivers: LiveDriver[] }>("/drivers/live-locations"),
    refetchInterval: 30_000, // every online cab; a 30 s refresh is plenty for an overview map
  });
}

export function useUpdateDriverLocation() {
  return useMutation({
    mutationFn: (loc: { lat: number; lng: number }) => api("/driver/location", { method: "POST", body: JSON.stringify(loc) }),
  });
}

export function useGoOffline() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/driver/offline", { method: "POST" }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["driver", "me"] });
      const prev = qc.getQueryData<DriverProfile>(["driver", "me"]);
      if (prev) qc.setQueryData<DriverProfile>(["driver", "me"], { ...prev, isOnline: false });
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(["driver", "me"], ctx.prev); },
    onSettled: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export function useAcceptOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) =>
      api<{ message: string; queued: boolean }>(`/rides/${rideId}/accept`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export function useRejectOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) => api(`/rides/${rideId}/reject`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export interface RidePaxRow {
  id: string;
  seq: number;
  name: string;
  gender: string | null;
  lat: number;
  lng: number;
  contactLabel: string;
  contactPhone: string | null;
  scheduledPickupTime?: string | null;
  pickedAt: string | null;
  droppedAt: string | null;
  noShow: boolean;
  arrivedAt?: string | null;
  /** When no-show may be marked (ISO); null until arrival at this stop is confirmed. */
  noShowOpensAt?: string | null;
  pickupOtp?: string;
  dropOtp?: string;
}

export function mapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

// Address-based directions link. Used as a fallback when a stop's PostGIS
// coordinates aren't available (e.g. the ride-detail request hasn't resolved
// yet, or an older ride has no pickup_point) — a driver should never be left
// with no way to navigate, even if it's slightly less precise than coords.
export function mapsUrlForAddress(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}&travelmode=driving`;
}

// Full multi-stop directions in the given order: origin = driver's current location,
// intermediate stops become ordered waypoints, the final stop is the destination.
// Google keeps the supplied order (we don't pass an optimize flag).
export function multiStopMapsUrl(stops: { lat: number; lng: number }[]): string {
  if (stops.length === 0) return "https://www.google.com/maps";
  if (stops.length === 1) return mapsUrl(stops[0].lat, stops[0].lng);
  const dest = stops[stops.length - 1];
  const waypoints = stops.slice(0, -1).map((s) => `${s.lat},${s.lng}`).join("|");
  return `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}&waypoints=${encodeURIComponent(waypoints)}&travelmode=driving`;
}

export function useRidePax(rideId?: string) {
  return useQuery({
    queryKey: ["ridepax", rideId],
    queryFn: () => api<{
      type: string; escortRequired: boolean; escortName: string | null;
      escortDroppedAt: string | null; escortOtp?: string; // escortOtp only present for supervisor/admin
      pax: RidePaxRow[];
    }>(`/rides/${rideId}/pax`),
    enabled: !!rideId,
    refetchInterval: 6_000,
  });
}

/** Fetch a single ride by id (includes dropLat/dropLng extracted from PostGIS). */
export function useRide(rideId?: string) {
  return useQuery({
    queryKey: ["ride", rideId],
    queryFn: () => api<RideRow>(`/rides/${rideId}`),
    enabled: !!rideId,
    refetchInterval: 10_000,
  });
}

// ─── Completed ride full detail ───────────────────────────────────────────────

export interface RidePassenger {
  seq: number;
  name: string;
  empId: string;
  gender: string;
  phone: string | null;
  pickupAddress: string;
  dropAddress: string;
  pickedAt: string | null;
  droppedAt: string | null;
  noShow: boolean;
}

export interface LocationPoint {
  lat: number;
  lng: number;
  recordedAt: string;
}

export interface RideDetail {
  id: string;
  type: string;
  status: string;
  pickupAddress: string;
  dropAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropLat: number | null;
  dropLng: number | null;
  distanceKm: number | null;
  price: number | null;
  vehicleType: string | null;
  paxCount: number;
  capacity: number;
  createdAt: string;
  completedAt: string | null;
  scheduledFor: string | null;
  acceptedAt: string | null;
  startedAt: string | null;
  plannedStartTime: string | null;
  driverReportingTime: string | null;
  supervisor: { fullName: string; email: string; phone: string | null; org: string | null } | null;
  driver: {
    id: string;
    fullName: string;
    phone: string;
    rating: number;
    vehicleType: string | null;
    vehicle: { regNo: string; capacity: number | null; fuelType: string | null } | null;
  } | null;
  vendor: { name: string } | null;
  passengers: RidePassenger[];
  locationTrail: LocationPoint[];
}

export function useRideDetail(rideId?: string) {
  return useQuery({
    queryKey: ["rideDetail", rideId],
    queryFn: () => api<RideDetail>(`/rides/${rideId}/detail`),
    enabled: !!rideId,
  });
}

export function useVerifyPickup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, paxId, otp }: { rideId: string; paxId: string; otp: string }) =>
      api(`/rides/${rideId}/pax/${paxId}/pickup`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ridepax"] }); qc.invalidateQueries({ queryKey: ["driver"] }); },
  });
}

export function useVerifyDrop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, paxId, otp }: { rideId: string; paxId: string; otp: string }) =>
      api(`/rides/${rideId}/pax/${paxId}/drop`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ridepax"] }); qc.invalidateQueries({ queryKey: ["driver"] }); },
  });
}

/** Supervisor/admin reverses a driver's no-show (only while the ride is still open). */
export function useUndoNoShow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, paxId }: { rideId: string; paxId: string }) =>
      api(`/rides/${rideId}/pax/${paxId}/undo-no-show`, { method: "POST" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ridepax"] }); qc.invalidateQueries({ queryKey: ["rides"] }); },
  });
}

/** Driver confirms arrival at one employee's stop (geofenced server-side). Starts the 5-minute no-show wait. */
export function useMarkPaxArrived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, paxId }: { rideId: string; paxId: string }) =>
      api(`/rides/${rideId}/pax/${paxId}/arrived`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ridepax"] }),
  });
}

export function useMarkNoShow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, paxId, vehicleNo }: { rideId: string; paxId: string; vehicleNo: string }) =>
      api(`/rides/${rideId}/pax/${paxId}/no-show`, { method: "POST", body: JSON.stringify({ vehicleNo }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ridepax"] }); qc.invalidateQueries({ queryKey: ["driver"] }); },
  });
}

// Airport ride pickup/drop OTP verification (driver enters the OTP the
// supervisor relayed). Pickup → in_progress, drop → completed.
export function useVerifyAirportPickup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, otp }: { rideId: string; otp: string }) =>
      api(`/rides/${rideId}/airport/pickup`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export function useVerifyAirportDrop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, otp }: { rideId: string; otp: string }) =>
      api(`/rides/${rideId}/airport/drop`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

// Escort return-drop OTP (logout escort rides only) — driver enters the OTP
// the supervisor relayed to them by phone/in person after confirming the
// escort's identity, verifying the escort was dropped back at the office.
export function useVerifyEscortDrop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, otp }: { rideId: string; otp: string }) =>
      api(`/rides/${rideId}/escort-drop`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ridepax"] }); qc.invalidateQueries({ queryKey: ["driver"] }); },
  });
}

export function useScheduledRides() {
  return useQuery({
    queryKey: ["driver", "scheduled"],
    queryFn: () => api<{ scheduled: RideRow[] }>("/driver/scheduled"),
    // Claimable only 4h+ ahead; `driver:rides_changed` refetches on claim/release.
    refetchInterval: useDriverPoll(60_000),
  });
}

export function useClaimRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) => api(`/rides/${rideId}/claim`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export function useReleaseRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) => api<{ fine: number }>(`/rides/${rideId}/release`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export interface NearbyDriver {
  id: string;
  fullName: string;
  phone: string;
  rating: number;
  vehicleType: string | null;
  isOnline: boolean;
  regNo: string | null;
  capacity: number | null;
  fuelType: string | null;
  distanceKm: number;
}

export function useNearbyDrivers(rideId: string | null, radius: number, enabled: boolean) {
  return useQuery({
    queryKey: ["nearbyDrivers", rideId, radius],
    queryFn: () => api<{ drivers: NearbyDriver[] }>(`/rides/${rideId}/nearby-drivers?radius=${radius}`),
    enabled: !!rideId && enabled,
    staleTime: 0,        // always fetch fresh — never use cached nearby list
    gcTime: 0,           // don't keep in cache after component unmounts
  });
}

export function useAssignRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, driverId, price }: { rideId: string; driverId: string; price?: number }) =>
      api(`/rides/${rideId}/assign`, { method: "POST", body: JSON.stringify({ driverId, ...(price ? { price } : {}) }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rides"] }),
  });
}

// ─── Driver issues (supervisor -> vendor + admin) ───────────────────────────

export interface IssueRow {
  id: string;
  supervisorId: string;
  driverId: string;
  vendorId: string;
  rideId?: string | null;
  description: string;
  issueType?: string | null;
  isSos?: boolean;
  status: "open" | "resolved";
  createdAt: string;
  driver?: { fullName: string; phone: string };
  supervisor?: { fullName: string; org: string | null; phone?: string | null };
  vendor?: { name: string };
  ride?: { pickupAddress: string; dropAddress: string; type: string; price: number | null; distanceKm: number | null; createdAt: string } | null;
}

export function useIssues() {
  return useQuery({ queryKey: ["issues"], queryFn: () => api<{ issues: IssueRow[] }>("/issues"), refetchInterval: 20_000 });
}

export function useCreateIssue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { rideId: string; description: string }) => api<IssueRow>("/issues", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["issues"] }),
  });
}

export type SosIssueType = "vehicle_issue" | "medical_emergency" | "other";

/** Driver creates a SOS alert — resolves supervisor from active ride. */
export function useCreateDriverSos() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { issueType: SosIssueType; description: string; rideId?: string }) =>
      api<IssueRow>("/issues/sos", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driverSos"] }),
  });
}

/** Fetch the driver's own SOS issues. */
export function useDriverSosIssues() {
  return useQuery({
    queryKey: ["driverSos"],
    queryFn: () => api<{ issues: IssueRow[] }>("/issues"),
    // `issue:message` refetches this instantly.
    refetchInterval: useDriverPoll(30_000),
  });
}

export interface IssueMessageRow {
  id: string;
  issueId: string;
  senderId: string;
  senderRole: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export function useIssueMessages(issueId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["issueMessages", issueId],
    queryFn: () => api<{ messages: IssueMessageRow[] }>(`/issues/${issueId}/messages`),
    enabled: !!issueId && enabled,
    refetchInterval: 5_000,
  });
}

export function useSendIssueMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ issueId, body }: { issueId: string; body: string }) =>
      api<IssueMessageRow>(`/issues/${issueId}/messages`, { method: "POST", body: JSON.stringify({ body }) }),
    onSuccess: (_res, v) => qc.invalidateQueries({ queryKey: ["issueMessages", v.issueId] }),
  });
}

export function useUpdateIssueStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: "open" | "resolved" }) => api(`/issues/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["issues"] }),
  });
}

// ─── Documents (KYC / vehicle) ──────────────────────────────────────────────

export interface DocumentRow {
  id: string;
  driverId: string;
  type: string;
  fileUrl: string;
  number: string | null;
  expiry: string | null;
  status: "pending" | "verified" | "rejected";
  rejectionNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

// Appends a short-lived access token so files render in <img>/<a>.
export function fileSrc(fileUrl: string): string {
  return `${fileUrl}?token=${tokenStore.access ?? ""}`;
}

export function useDriverDocuments() {
  return useQuery({ queryKey: ["driver", "documents"], queryFn: () => api<{ documents: DocumentRow[] }>("/driver/documents") });
}

export function useUploadDriverDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) => api<DocumentRow>("/driver/documents", { method: "POST", body: form }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["driver", "documents"] });
      // The profile carries the profile photo and the KYC banners.
      void qc.invalidateQueries({ queryKey: ["driver", "me"] });
    },
  });
}

export function useDeleteDriverDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/documents/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["driver", "documents"] });
      void qc.invalidateQueries({ queryKey: ["driver", "me"] });
    },
  });
}

export function useDriverDocsForVendor(driverId: string | null) {
  return useQuery({
    queryKey: ["documents", driverId],
    queryFn: () => api<{ documents: DocumentRow[] }>(`/drivers/${driverId}/documents`),
    enabled: !!driverId,
  });
}

export function useSetDocumentStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ driverId, docId, status, rejectionNote }: { driverId: string; docId: string; status: DocumentRow["status"]; rejectionNote?: string }) =>
      api(`/drivers/${driverId}/documents/${docId}`, { method: "PATCH", body: JSON.stringify({ status, rejectionNote }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["documents"] });
      qc.invalidateQueries({ queryKey: ["drivers"] });
      qc.invalidateQueries({ queryKey: ["pendingDocsCount"] });
    },
  });
}

export interface Paginated<T> {
  rides?: T[];
  drivers?: T[];
  vendors?: T[];
  total: number;
  page: number;
  limit: number;
}

export function useRides(params?: { status?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs}` : "";
  return useQuery({
    queryKey: ["rides", params ?? {}],
    queryFn: () => api<Paginated<RideRow>>(`/rides${suffix}`),
    refetchInterval: 15_000,
  });
}

// ─── Vendors ──────────────────────────────────────────────────────────────────

export interface VendorRow {
  id: string;
  name: string;
  vendorCode?: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  createdAt: string;
  user?: { email: string; isActive: boolean };
  _count?: { drivers: number; vehicles: number; rides: number };
}

export function useVendors(params?: { limit?: number; page?: number; q?: string }) {
  const sp = new URLSearchParams();
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.page) sp.set("page", String(params.page));
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  const qs = sp.toString() ? `?${sp.toString()}` : "";
  return useQuery({
    queryKey: ["vendors", params ?? {}],
    queryFn: () => api<Paginated<VendorRow>>(`/vendors${qs}`),
  });
}

/** Look up a vendor by their Vendor Code (e.g. VND-A1B2C3). Public — no auth required. */
export function useVendorByCode(code: string) {
  return useQuery({
    queryKey: ["vendorByCode", code.toUpperCase()],
    queryFn: () => api<{ id: string; name: string; vendorCode: string }>(
      `/vendors/by-code/${code.toUpperCase()}`,
      { auth: false },
    ),
    enabled: /^VND-[A-Z0-9]{6}$/.test(code.toUpperCase()),
    retry: false,
  });
}

/** Fetches the logged-in vendor user's own vendor record (name + code). */
export function useVendorProfile() {
  return useQuery({
    queryKey: ["vendorProfile"],
    queryFn: () => api<VendorProfile>("/vendor/profile"),
  });
}

export interface VendorProfile {
  id: string;
  name: string;
  vendorCode: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
}

/** Vendor edits their own company name + contact details (Settings). */
export function useUpdateVendorProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: Partial<Pick<VendorProfile, "name" | "contactName" | "contactPhone" | "contactEmail">>) =>
      api<VendorProfile>("/vendor/profile", { method: "PATCH", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vendorProfile"] }),
  });
}

export function useCreateVendorAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { company: string; contactName: string; contactEmail: string; contactPhone: string; email: string; password: string }) =>
      api<{ vendorId: string; userId: string; name: string }>("/admin/vendors", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vendors"] }),
  });
}

// ─── Tenants (admin provisions company + supervisor) ────────────────────────

export interface TenantRow {
  id: string;
  email: string;
  fullName: string;
  org: string | null;
  isActive: boolean;
  createdAt: string;
  employeeCount: number;
  rideCount: number;
}

export function useTenants(q?: string) {
  const term = q?.trim();
  return useQuery({
    queryKey: ["tenants", term ?? ""],
    queryFn: () => api<{ tenants: TenantRow[] }>(term ? `/admin/tenants?q=${encodeURIComponent(term)}` : "/admin/tenants"),
    placeholderData: (prev) => prev,
  });
}

export function useCreateTenant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { company: string; fullName: string; email: string; password: string }) =>
      api<TenantRow>("/admin/tenants", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tenants"] }),
  });
}

export function useSetTenantActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api(`/admin/tenants/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tenants"] }),
  });
}

// ─── Registration Requests ────────────────────────────────────────────────────

export interface RegistrationRequestRow {
  id: string;
  role: "supervisor" | "vendor";
  fullName: string;
  email: string;
  mobile: string;
  companyName: string;
  gstin?: string | null;
  address: string;
  status: "pending" | "approved" | "rejected";
  reviewNote?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
}

export function useRegistrationRequests(status?: string) {
  const suffix = status ? `?status=${status}` : "";
  return useQuery({
    queryKey: ["registrationRequests", status ?? "all"],
    queryFn: () => api<{ requests: RegistrationRequestRow[] }>(`/admin/registration-requests${suffix}`),
    refetchInterval: 20_000,
  });
}

export function useReviewRegistrationRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, reviewNote }: { id: string; decision: "approved" | "rejected"; reviewNote?: string }) =>
      api(`/admin/registration-requests/${id}`, { method: "PATCH", body: JSON.stringify({ decision, reviewNote }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["registrationRequests"] });
      qc.invalidateQueries({ queryKey: ["tenants"] });
      qc.invalidateQueries({ queryKey: ["vendors"] });
    },
  });
}

/** Public — no auth required. Submits a vendor/supervisor account request. */
export function useSubmitRegistrationRequest() {
  return useMutation({
    mutationFn: (payload: {
      role: "supervisor" | "vendor";
      fullName: string;
      email: string;
      password: string;
      mobile: string;
      companyName: string;
      gstin?: string;
      address: string;
    }) => api<{ id: string; message: string }>("/auth/register-request", {
      method: "POST",
      auth: false,
      body: JSON.stringify(payload),
    }),
  });
}

// ─── Drivers ──────────────────────────────────────────────────────────────────

export interface DriverRow {
  id: string;
  fullName: string;
  phone: string;
  altPhone?: string | null;
  vendorId: string;
  status: "pending" | "active" | "blacklisted" | "expired" | "removed" | "rejected";
  kycStatus: "pending" | "approved" | "rejected" | "expired";
  isOnline: boolean;
  rating: number;
  createdAt: string;
  // Licence / ID details
  dlNumber?: string | null;
  dlExpiry?: string | null;
  govIdNumber?: string | null;
  vendor?: { name: string };
  // Seats / fuel are filled in later; a new sign-up has only the reg number.
  vehicle?: { regNo: string; capacity: number | null; fuelType: string | null } | null;
  /** Driver-entered vehicle info (Vehicle info card) — fallback for display. */
  vehicleType?: string | null;
  seats?: number | null;
  expiredDocTypes?: string[];
  photoUrl?: string | null;
  /** Present when requested with withStats: ALL the driver's rides, counted by the server. */
  stats?: { rides: number; completed: number; earnings: number };
  /** Documents this driver has uploaded that still await review. */
  pendingDocs?: number;
  /** Which document types are waiting; renewal = the driver already has a verified copy. */
  pendingDocList?: Array<{ type: string; renewal: boolean }>;
}

const DOC_LABELS: Record<string, string> = {
  aadhaar: "Aadhaar", dl: "Driving licence", rc: "RC", puc: "PUC", insurance: "Insurance",
  fitness_certificate: "Fitness", commercial_permit: "Permit", road_tax: "Road tax", photo: "Photo",
};
/** e.g. "Insurance (renewal), PUC" */
export function pendingDocsText(list: DriverRow["pendingDocList"]): string {
  return (list ?? [])
    .map((x) => `${DOC_LABELS[x.type] ?? x.type}${x.renewal ? " (renewal)" : ""}`)
    .join(", ");
}

/**
 * The status the Drivers tab shows: ACTIVE only when the account is active AND KYC
 * is approved. Anything else that is not blacklisted is PENDING.
 */
export function driverDisplayStatus(d: Pick<DriverRow, "status" | "kycStatus">): "active" | "pending" | "blacklisted" {
  if (d.status === "blacklisted") return "blacklisted";
  return d.status === "active" && d.kycStatus === "approved" ? "active" : "pending";
}

/** One-line vehicle summary, e.g. "Sedan · Diesel · 4 seats". Never "null". */
export function vehicleSummary(d: Pick<DriverRow, "vehicle" | "vehicleType" | "seats">): string {
  const type = d.vehicleType ? d.vehicleType[0].toUpperCase() + d.vehicleType.slice(1) : null;
  const seats = d.vehicle?.capacity ?? d.seats ?? null;
  const parts = [type, d.vehicle?.fuelType ?? null, seats ? `${seats} seats` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Details not added yet";
}

export function useDriver(id: string | null) {
  return useQuery({
    queryKey: ["driver", id],
    queryFn: () => api<DriverRow>(`/drivers/${id}`),
    enabled: !!id,
  });
}

export function usePendingDocsCount() {
  return useQuery({
    queryKey: ["pendingDocsCount"],
    queryFn: () => api<{ count: number }>("/drivers/pending-docs-count"),
    refetchInterval: 30_000,
  });
}

export function useUpdateDriverProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { fullName?: string; altPhone?: string | null; dlNumber?: string | null; dlExpiry?: string | null; govIdNumber?: string | null }) =>
      api("/driver/profile", { method: "PATCH", body: JSON.stringify(p) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "me"] });
    },
  });
}

export function useDrivers(params?: { vendorId?: string; status?: string; q?: string; page?: number; limit?: number; withStats?: boolean; view?: "active" | "pending" | "blacklisted"; docsPending?: boolean }) {
  const sp = new URLSearchParams();
  if (params?.vendorId) sp.set("vendorId", params.vendorId);
  if (params?.status && params.status !== "all") sp.set("status", params.status);
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  if (params?.page) sp.set("page", String(params.page));
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.withStats) sp.set("withStats", "1");
  if (params?.view) sp.set("view", params.view);
  if (params?.docsPending) sp.set("docsPending", "1");
  const qs = sp.toString() ? `?${sp.toString()}` : "";
  return useQuery({
    queryKey: ["drivers", params ?? {}],
    queryFn: () => api<Paginated<DriverRow>>(`/drivers${qs}`),
    refetchInterval: 20_000,
    // Keep the old page on screen while the next one loads (no flicker when paging).
    placeholderData: (prev) => prev,
  });
}

/** Vendor headline numbers (dashboard, earnings, sidebar badge), counted by the server over the whole fleet. */
export interface FleetSummary {
  drivers: { total: number; active: number; online: number; pending: number; pendingKyc: number; blacklisted: number; docsPendingDrivers: number };
  earnings: { total: number; completedRides: number };
  top: Array<{ id: string; fullName: string; rating: number; rides: number; earnings: number }>;
}
export function useDriverSummary() {
  return useQuery({
    queryKey: ["drivers", "summary"],
    queryFn: () => api<FleetSummary>("/drivers/summary"),
    refetchInterval: 30_000,
  });
}
export function useUpdateDriverStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: DriverRow["status"] }) =>
      api(`/drivers/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["drivers"] }),
  });
}

export function useCreateDriver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { phone: string; fullName: string; vehicleNo: string }) =>
      api<DriverRow>("/drivers", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["drivers"] }),
  });
}

// ─── Admin: possible duplicate accounts ─────────────────────────────────────

type FlagDriver = { id: string; fullName: string; phone: string; status: string; vendor?: { name: string } | null } | null;

export interface IdentityFlagRow {
  id: string;
  kind: string;
  detail: string | null;
  createdAt: string;
  resolvedAt: string | null;
  driver: FlagDriver;
  otherDriver: FlagDriver;
}

export function useIdentityFlags() {
  return useQuery({
    queryKey: ["identityFlags"],
    queryFn: () => api<{ flags: IdentityFlagRow[] }>("/admin/identity-flags"),
    refetchInterval: 60_000,
  });
}

export function useResolveIdentityFlag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/admin/identity-flags/${id}/resolve`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["identityFlags"] }),
  });
}

/**
 * Vendor/admin rejects a pending sign-up request. NOT a blacklist — the phone
 * and vehicle number are freed so the person can apply again.
 */
export function useRejectSignup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (driverId: string) => api(`/drivers/${driverId}/reject-signup`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["drivers"] }),
  });
}

/**
 * Vendor/admin deletes a driver account (soft delete: history kept, details
 * freed so the person can sign up again, e.g. under another vendor).
 */
export function useRemoveDriver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (driverId: string) => api(`/drivers/${driverId}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["drivers"] });
      qc.invalidateQueries({ queryKey: ["pendingDocsCount"] });
    },
  });
}

// ─── Employees (supervisor) ─────────────────────────────────────────────────

export interface EmployeeRow {
  id: string;
  empId: string;
  name: string;
  gender: string;
  phone: string | null;
  pickupAddress: string;
  dropAddress: string;
  shiftStart: string;
  shiftEnd: string;
  companyLabel?: string | null;
  createdAt: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropLat?: number | null;
  dropLng?: number | null;
}

export interface CreateEmployeePayload {
  empId: string;
  name: string;
  gender: "male" | "female" | "other";
  phone?: string;
  pickupLocation: { lat: number; lng: number };
  dropLocation: { lat: number; lng: number };
  pickupAddress: string;
  dropAddress: string;
  shiftStart: string;
  shiftEnd: string;
  companyLabel?: string;
}

// Maps a UI/CSV row (area names, M/F, free-form phone) to the backend payload
// (lat/lng geo points, male/female, normalized phone).
export function buildEmployeePayload(row: {
  empId: string;
  name: string;
  gender: string;
  phone?: string;
  pickup: string;
  drop?: string;
  loginTime: string;
  logoutTime: string;
}): CreateEmployeePayload {
  const pickup = getPoint(row.pickup);
  const dropName = row.drop || DROP;
  const drop = getPoint(dropName);
  return {
    empId: row.empId,
    name: row.name,
    gender: row.gender?.toUpperCase().startsWith("F") ? "female" : "male",
    // "+91XXXXXXXXXX", or omitted if it isn't a valid Indian mobile.
    phone: normalizeMobile(row.phone) ?? undefined,
    pickupLocation: { lat: pickup.lat, lng: pickup.lng },
    dropLocation: { lat: drop.lat, lng: drop.lng },
    pickupAddress: row.pickup,
    dropAddress: dropName,
    shiftStart: row.loginTime,
    shiftEnd: row.logoutTime,
  };
}

export function useEmployees() {
  return useQuery({
    queryKey: ["employees"],
    queryFn: () => api<{ employees: EmployeeRow[]; total: number }>("/employees"),
  });
}

export function useCreateEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateEmployeePayload) =>
      api<EmployeeRow>("/employees", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
  });
}

export function useDeleteEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/employees/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
  });
}

/** Assign / change an employee's company label (office group). */
export function useUpdateEmployeeCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, companyLabel }: { id: string; companyLabel: string | null }) =>
      api(`/employees/${id}`, { method: "PATCH", body: JSON.stringify({ companyLabel }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
  });
}

export function useBulkCreateEmployees() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateEmployeePayload[]) =>
      api<{ successCount: number; failCount: number; results: { success: boolean; empId: string; error?: string }[] }>(
        "/employees/bulk",
        { method: "POST", body: JSON.stringify(payload) },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
  });
}

// ─── OTD Report ───────────────────────────────────────────────────────────────

export interface OtdReportRow {
  sNo: number;
  facility: string;
  office: string;
  date: string;
  tripTypeShiftTime: string;
  tripId: string;
  vehicleId: string;
  registrationNo: string;
  vendor: string;
  plannedEmployeeCount: number;
  travelledEmployeeCount: number;
  firstEmployeeSignin: string;
  lastEmployeeSignin: string;
  tripStartDelayMin: number | null;
  tripKm: number | null;
  delayCause: string;
  plannedStartTime: string;
  logoutGraceTimeSecs: number;
  targetTime: string;
  actualStartTime: string;
  driverReportingTime: string;
  lastEmployeeName: string;
  lastEmployeeSigninTime: string;
  price: number | null;
  distanceKm: number | null;
}

export function useOtdReport(from: string, to: string, enabled: boolean) {
  return useQuery({
    queryKey: ["otdReport", from, to],
    queryFn: () => api<{ rows: OtdReportRow[]; total: number; from: string; to: string }>(
      `/supervisor/reports/otd?from=${from}&to=${to}`
    ),
    enabled,
    staleTime: 2 * 60 * 1000,
  });
}

// ─── Supervisor Dashboard ─────────────────────────────────────────────────────

export interface SupervisorDashboardData {
  kpis: {
    ridesToday: number;
    ridesThisWeek: number;
    completedThisMonth: number;
    activeRides: number;
    broadcastingRides: number;
    totalEmployees: number;
    spendToday: number;
    spendMonth: number;
    otdPct: number | null;
    openIssues: number;
    sosThisMonth: number;
    employeesCoveredThisWeek: number;
    coveragePct: number;
  };
  otdTrend: Array<{ date: string; otdPct: number; total: number; onTime: number }>;
  delayCounts: { early: number; onTime: number; employee: number; driver: number; noData: number };
  volumeTrend: Array<{ date: string; login: number; logout: number; total: number }>;
  recentIssues: Array<{
    id: string;
    isSos: boolean;
    issueType: string | null;
    description: string;
    createdAt: string;
    driver: { fullName: string } | null;
  }>;
}

export function useSupervisorDashboard() {
  return useQuery({
    queryKey: ["supervisorDashboard"],
    queryFn: () => api<SupervisorDashboardData>("/supervisor/dashboard"),
    refetchInterval: 30_000,
  });
}

// ─── Live Ops Board ───────────────────────────────────────────────────────────

export interface LiveOpsTile {
  count: number;
  total: number;
  female: number;
  male: number;
}

export interface LiveOpsData {
  generated:        LiveOpsTile;
  yetToStart:       LiveOpsTile;
  notDownloaded:    LiveOpsTile;
  onTime:           LiveOpsTile & { onTimePickupPct: number | null };
  delayed:          LiveOpsTile;
  inProgressNoTime: LiveOpsTile;
  completedOnTime:  LiveOpsTile & { otaPct: number | null };
  completedTotal:   LiveOpsTile;
}

export function useLiveOps() {
  return useQuery({
    queryKey: ["liveOps"],
    queryFn: () => api<LiveOpsData>("/supervisor/live-ops"),
    refetchInterval: 15_000,
  });
}

// ─── Saved Groups Report ──────────────────────────────────────────────────────

export interface SavedGroupReportRow {
  id: string;
  name: string;
  rideType: string;
  vehicleType: string | null;
  employeeCount: number;
  officeName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  totalRides: number;
  completedRides: number;
  totalRevenue: number;
  avgFare: number;
}

export function useSavedGroupsReport() {
  return useQuery({
    queryKey: ["savedGroupsReport"],
    queryFn: () => api<{ report: SavedGroupReportRow[] }>("/supervisor/route-templates/report"),
    staleTime: 2 * 60_000,
  });
}

// ─── Supervisor → Driver Payments ─────────────────────────────────────────────

export interface PendingPaymentRide {
  /** Discriminates a normal ride from a rental — drives which pay endpoints to hit. */
  kind?: "ride" | "rental";
  id: string;
  type: string;
  price: number | null;
  escortCharge: number | null;
  totalAmount: number | null;
  amount: number;
  distanceKm: number | null;
  pickupAddress: string;
  dropAddress: string;
  completedAt: string | null;
  paymentStatus: string;
  /** Rental-only: base fare + overage breakdown. */
  basePrice?: number;
  overageAmount?: number;
  /** upi://pay intent string, or null if the driver has no verified UPI. */
  upiIntent: string | null;
  payeeName: string | null;
  driver: {
    id: string;
    fullName: string;
    phone: string;
    upiVpa: string | null;
    upiVpaName: string | null;
    upiVerified: boolean;
  } | null;
}

export function usePendingPayments() {
  return useQuery({
    queryKey: ["pendingPayments"],
    queryFn: () => api<{ rides: PendingPaymentRide[] }>("/payments/pending"),
    refetchInterval: 20_000,
  });
}

export interface PaidPaymentRow {
  kind: "ride" | "rental";
  id: string;
  type: string;
  amount: number;
  price: number | null;
  escortCharge: number | null;
  tollCharge?: number | null;
  totalAmount: number | null;
  distanceKm: number | null;
  pickupAddress: string;
  dropAddress: string;
  completedAt: string | null;
  paymentStatus: string;
  paymentRef: string | null;
  paidAt: string | null;
  paymentReceivedAt: string | null;
  driver: { id: string; fullName: string; phone: string } | null;
}

export function usePaymentHistory() {
  return useQuery({
    queryKey: ["paymentHistory"],
    queryFn: () => api<{ rides: PaidPaymentRow[] }>("/payments/history"),
    refetchInterval: 60_000,
  });
}

// ── Rental detail (trail + receipt) ──────────────────────────────────────────
export interface RentalDetail {
  id: string;
  status: string;
  customerName: string;
  customerPhone: string;
  vehicleType: string;
  packageKey: string;
  hours: number;
  km: number;
  basePrice: number;
  pickupAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  scheduledFor: string | null;
  createdAt: string;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  elapsedSec: number;
  distanceM: number;
  distanceKm: number;
  overageHours: number;
  overageKm: number;
  overageAmount: number;
  totalAmount: number | null;
  noShow: boolean;
  paymentStatus: string;
  paymentRef: string | null;
  paidAt: string | null;
  paymentReceivedAt: string | null;
  driver: { fullName: string; phone: string; vehicleType: string | null; vehicle: { regNo: string; fuelType: string } | null } | null;
  supervisor: { fullName: string; org: string | null; phone: string | null } | null;
  locationTrail: { lat: number; lng: number; recordedAt: string }[];
}

export function useRentalDetail(rentalId?: string) {
  return useQuery({
    queryKey: ["rentalDetail", rentalId],
    queryFn: () => api<RentalDetail>(`/supervisor/rentals/${rentalId}/detail`),
    enabled: !!rentalId,
  });
}

// ─── Supervisor pay-QR (direct UPI, untracked) ────────────────────────────────

export interface RidePayQr {
  upiIntent: string;
  payeeName: string;
  amount: number;
}

export function useRidePayQr(rideId: string | undefined) {
  return useQuery({
    queryKey: ["ridePayQr", rideId],
    queryFn: () => api<RidePayQr>(`/rides/${rideId}/pay-qr`),
    enabled: !!rideId,
    retry: false,
  });
}

/** Mark a completed ride as paid directly, recording the last 4 UTR digits. */
export function useMarkRidePaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rideId, txnRef }: { rideId: string; txnRef: string }) =>
      api<{ ok: boolean; alreadyPaid?: boolean }>(`/rides/${rideId}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({ txnRef }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pendingPayments"] });
      qc.invalidateQueries({ queryKey: ["rides"] });
    },
  });
}

/** Mark a completed rental as paid (direct UPI), recording the UTR last-4. */
export function useMarkRentalPaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, txnRef }: { id: string; txnRef: string }) =>
      api<{ ok: boolean; alreadyPaid?: boolean }>(`/payments/rentals/${id}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({ txnRef }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pendingPayments"] });
      qc.invalidateQueries({ queryKey: ["rentals"] });
    },
  });
}

/** Driver confirms they received the direct UPI payment (matched the UTR). */
export function useMarkRideReceived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rideId: string) =>
      api<{ ok: boolean; alreadyReceived?: boolean }>(`/rides/${rideId}/mark-received`, {
        method: "POST",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "rides"] });
      qc.invalidateQueries({ queryKey: ["driver", "trips"] });
    },
  });
}

// ─── Driver ride credits + pack purchase ──────────────────────────────────────

export interface PackDefinition {
  key: string;
  credits: number;
  /** Base price before GST. */
  price: number;
  validityDays: number;
  /** #5: GST amount and the total the driver pays. */
  gst: number;
  total: number;
  gstRatePercent: number;
}

/** GST tax invoice (#5) — same shape for driver and admin. */
export interface InvoiceView {
  invoiceNo: string;
  invoiceDate: string;
  seller: { legalName: string; gstin: string; state: string; stateCode: string; address: string | null };
  buyer: { name: string; phone: string; state: string };
  placeOfSupply: string;
  item: { description: string; sac: string | null; quantity: number; credits: number };
  amounts: { taxable: number; cgstRate: number; cgst: number; sgstRate: number; sgst: number; total: number };
  amountInWords: string;
  payment: { gatewayOrderId: string; gatewayPaymentId: string | null };
}

/** Fetch an invoice: driver `/driver/purchases/:id/invoice`, admin `/admin/pack-sales/:id/invoice`. */
export function useInvoice(path: string | null) {
  return useQuery({
    queryKey: ["invoice", path],
    queryFn: () => api<InvoiceView>(path!),
    enabled: !!path,
    staleTime: Infinity,
  });
}

export interface PackSaleRow {
  id: string;
  driverId: string;
  driverName: string | null;
  driverPhone: string | null;
  vendorName: string | null;
  packKey: string;
  credits: number;
  amount: number;
  baseAmount: number;
  gstAmount: number;
  invoiceNo: string | null;
  gatewayOrderId: string;
  gatewayPaymentId: string | null;
  paidAt: string | null;
}

/** Admin: successful pack purchases in [from, to] (#15). */
export function usePackSales(from?: string, to?: string) {
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  return useQuery({
    queryKey: ["admin", "pack-sales", from ?? null, to ?? null],
    queryFn: () => api<{
      rows: PackSaleRow[];
      aggregates: { totalRevenue: number; totalBase: number; totalGst: number; totalCredits: number; packCount: number };
    }>(`/admin/pack-sales${qs.toString() ? `?${qs}` : ""}`),
  });
}

export interface CreditPackView {
  id: string;
  source: string;
  creditsRemaining: number;
  creditsTotal: number;
  expiresAt: string;
  status: string;
}

export function usePackCatalog() {
  return useQuery({
    queryKey: ["packCatalog"],
    queryFn: () => api<{ packs: PackDefinition[] }>("/driver/packs/catalog"),
    staleTime: 60 * 60 * 1000,
  });
}

export function useDriverCredits() {
  return useQuery({
    queryKey: ["driverCredits"],
    queryFn: () => api<{ available: number; packs: CreditPackView[] }>("/driver/credits"),
    refetchInterval: useDriverPoll(30_000),
  });
}

export interface PackPurchase {
  id: string;
  packKey: string;
  credits: number;
  /** Total paid (GST included for new orders). */
  amount: number;
  baseAmount: number | null;
  gstAmount: number | null;
  /** Set for GST orders; older orders have no invoice. */
  invoiceNo: string | null;
  status: string;
  gatewayOrderId: string;
  paidAt: string | null;
  createdAt: string;
}

/** The driver's own successful pack purchases (newest first). */
export function useDriverPurchases() {
  return useQuery({
    // Under "driverCredits" so a purchase refreshes it with the balance.
    queryKey: ["driverCredits", "purchases"],
    queryFn: () => api<{ purchases: PackPurchase[] }>("/driver/purchases"),
  });
}

export interface NearbyCab {
  id: string;
  lat: number;
  lng: number;
  vehicleType: string | null;
  bearing: number | null;
}

/**
 * Live online cabs near the pickup, for the booking-map moving-car overlay.
 * Polls every 5s while enabled (a pickup point + step 3 map is visible).
 */
export function useNearbyCabs(
  lat: number | null | undefined,
  lng: number | null | undefined,
  vehicleType?: string | null,
  enabled = true,
) {
  const on = enabled && lat != null && lng != null;
  return useQuery({
    queryKey: ["nearbyCabs", lat, lng, vehicleType],
    queryFn: () => {
      const params = new URLSearchParams({ lat: String(lat), lng: String(lng) });
      if (vehicleType) params.set("vehicleType", vehicleType);
      return api<{ cabs: NearbyCab[] }>(`/rides/nearby-cabs?${params.toString()}`);
    },
    enabled: on,
    refetchInterval: on ? 5_000 : false,
  });
}

export interface DriverStats {
  totalEarnings: number;
  trips: number;
  creditsLeft: number;
  totalExpenses: number;
  profit: number;
}

export function useDriverStats() {
  return useQuery({
    queryKey: ["driver", "stats"],
    queryFn: () => api<DriverStats>("/driver/stats"),
    refetchInterval: useDriverPoll(60_000),
  });
}

export interface PackOrderResult {
  orderId: string;
  paymentSessionId: string; // Cashfree JS checkout session
  amount: number;           // rupees
  currency: string;
  appId: string;
  env: string;              // 'sandbox' | 'production'
  packKey: string;
  credits: number;
}

export function useCreatePackOrder() {
  return useMutation({
    mutationFn: (packKey: string) =>
      api<PackOrderResult>("/driver/packs/order", { method: "POST", body: JSON.stringify({ packKey }) }),
  });
}

export function useVerifyPackPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderId: string }) =>
      api<{ activated: boolean; packId?: string; credits: number }>("/driver/packs/verify", {
        method: "POST",
        body: JSON.stringify(p),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driverCredits"] });
      qc.invalidateQueries({ queryKey: ["driver"] });
    },
  });
}

// ─── Driver payable UPI (validated) ───────────────────────────────────────────

export function useSaveDriverUpi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vpa: string) =>
      api<{ upiVpa: string; upiVpaName: string; upiVerified: boolean }>("/driver/upi", {
        method: "POST",
        body: JSON.stringify({ vpa }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "me"] });
    },
  });
}

// ─── Driver live location for a ride ─────────────────────────────────────────

export function useRideDriverLocation(rideId: string | undefined) {
  return useQuery({
    queryKey: ["rideDriverLocation", rideId],
    queryFn: () => api<{ lat: number | null; lng: number | null }>(`/rides/${rideId}/driver-location`),
    enabled: !!rideId,
    refetchInterval: 8_000, // fallback polling if socket misses
    staleTime: 0,
  });
}

// ─── Rentals ──────────────────────────────────────────────────────────────────

export interface RentalPack {
  key: string;
  vehicleType: "sedan" | "suv";
  hours: number;
  km: number;
  basePrice: number;
  extraPerKm: number;
  extraPerHr: number;
  popular?: boolean;
}

export interface RentalRow {
  id: string;
  customerName: string;
  customerPhone: string;
  vehicleType: "sedan" | "suv";
  packageKey: string;
  hours: number;
  km: number;
  basePrice: number;
  extraPerKm: number;
  extraPerHr: number;
  pickupAddress: string;
  scheduledFor: string | null;
  status: "broadcasting" | "assigned" | "in_progress" | "completed" | "cancelled" | "expired";
  noShow?: boolean;
  notes: string | null;
  createdAt: string;
  // Lifecycle timestamps + state (present once the ride progresses).
  acceptedAt?: string | null;
  arrivedAt?: string | null;
  startedAt?: string | null;
  overageStartedAt?: string | null;
  overageAgreed?: boolean;
  completedAt?: string | null;
  // Frozen final figures (completed rentals).
  distanceM?: number;
  overageAmount?: number;
  totalAmount?: number | null;
  // Payment status reflection (completed rentals) — paid on the Payments screen.
  paymentStatus?: string;
  paymentRef?: string | null;
  paidAt?: string | null;
  paymentReceivedAt?: string | null;
  // OTPs — ONLY populated on the supervisor's list (driver never receives them).
  pickupOtp?: string | null;
  dropOtp?: string | null;
  // Driver + vehicle details — supervisor view only.
  driver?: {
    fullName: string;
    phone: string;
    vehicleType?: string | null;
    vehicle?: { regNo: string; fuelType: string } | null;
  } | null;
  // Rough driver→pickup ETA while assigned (supervisor view only).
  eta?: { etaKm: number; etaMin: number } | null;
  supervisor?: { fullName: string; org: string | null } | null;
}

/** Live progress of a rental ride (shared shape for driver + supervisor). */
export interface RentalProgress {
  status: RentalRow["status"];
  elapsedMin: number;
  distanceKm: number;
  includedHours: number;
  includedKm: number;
  limitReached: boolean;
  overageAgreed: boolean;
  overageStartedAt: string | null;
  overage: {
    overHours: number;
    overKm: number;
    hoursAmount: number;
    kmAmount: number;
    overageAmount: number;
  };
  basePrice: number;
  finalOverageAmount: number;
  finalTotal: number;
}

// ── Supervisor ──
export function useRentalPacks(vehicleType?: "sedan" | "suv") {
  return useQuery({
    queryKey: ["rentalPacks", vehicleType ?? "all"],
    queryFn: () => api<{ packs: RentalPack[] }>(`/supervisor/rentals/packs${vehicleType ? `?vehicleType=${vehicleType}` : ""}`),
    staleTime: 60 * 60 * 1000,
  });
}

export function useRentals() {
  return useQuery({
    queryKey: ["rentals"],
    queryFn: () => api<{ rentals: RentalRow[] }>("/supervisor/rentals"),
    refetchInterval: 15_000,
  });
}

export interface CreateRentalPayload {
  customerName: string;
  customerPhone: string;
  vehicleType: "sedan" | "suv";
  packageKey: string;
  pickupAddress: string;
  pickupPoint?: { lat: number; lng: number };
  scheduledFor?: string;
  notes?: string;
}

export function useCreateRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: CreateRentalPayload) =>
      api<{ id: string }>("/supervisor/rentals", { method: "POST", body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rentals"] }),
  });
}

export function useCancelRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/supervisor/rentals/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rentals"] }),
  });
}

/** Permanently remove a cancelled/completed rental from the supervisor's list. */
export function useRemoveRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/supervisor/rentals/${id}/remove`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rentals"] }),
  });
}

// ── Airport rides ──────────────────────────────────────────────────────────

export interface AirportRideRow {
  id: string;
  status: string;
  airportDirection: "to_airport" | "from_airport" | null;
  airportTerminal: "T1" | "T2" | null;
  paxName: string | null;
  paxPhone: string | null;
  flightNumber: string | null;
  vehicleType: string | null;
  pickupAddress: string;
  dropAddress: string;
  distanceKm: number | null;
  price: number | null;
  tollCharge: number | null;
  totalAmount: number | null;
  scheduledFor: string | null;
  createdAt: string;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  airportPickupOtp: string | null;
  airportDropOtp: string | null;
  airportPickupAt: string | null;
  airportDropAt: string | null;
  paymentStatus: string;
  driver: { fullName: string; phone: string; vehicle: { regNo: string } | null } | null;
}

export interface CreateAirportPayload {
  direction: "to_airport" | "from_airport";
  terminal: "T1" | "T2";
  cityPoint: { lat: number; lng: number };
  cityAddress: string;
  paxName: string;
  paxPhone: string;
  flightNumber?: string | null;
  vehicleType: "hatchback" | "sedan" | "suv";
  distanceKm: number;
  tollCharge?: number;
  scheduledFor?: string;
}

export function useAirportRides() {
  return useQuery({
    queryKey: ["airport-rides"],
    queryFn: () => api<{ rides: AirportRideRow[] }>("/supervisor/airport"),
    refetchInterval: 15_000,
  });
}

export function useCreateAirportRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: CreateAirportPayload) =>
      api<{ ride: { id: string; status: string }; nearbyCount: number }>("/rides/airport", {
        method: "POST",
        body: JSON.stringify(p),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["airport-rides"] }),
  });
}

/** Supervisor cancels an airport ride (reuses the generic ride-cancel endpoint). */
export function useCancelAirportRide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/rides/${id}/cancel`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["airport-rides"] }),
  });
}

// ── Driver ──
export function useDriverRentalsAvailable() {
  return useQuery({
    queryKey: ["driver", "rentals", "available"],
    queryFn: () => api<{ rentals: RentalRow[] }>("/driver/rentals/available"),
    refetchInterval: useDriverPoll(30_000),
    // Never serve a stale snapshot — a cancelled/claimed rental must drop off
    // the list, not linger from cache.
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });
}

export function useDriverRentalsMine() {
  return useQuery({
    queryKey: ["driver", "rentals", "mine"],
    queryFn: () => api<{ rentals: RentalRow[] }>("/driver/rentals/mine"),
    // Own actions invalidate this; `driver:rentals_changed` covers a supervisor cancel.
    refetchInterval: useDriverPoll(30_000),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });
}

/** Completed rentals for the driver's trip history. */
export interface RentalHistoryRow {
  id: string;
  customerName: string;
  customerPhone: string;
  vehicleType: "sedan" | "suv";
  packageKey: string;
  hours: number;
  km: number;
  basePrice: number;
  extraPerKm: number;
  extraPerHr: number;
  pickupAddress: string;
  status: string;
  noShow?: boolean;
  notes: string | null;
  startedAt: string | null;
  completedAt: string | null;
  distanceM: number;
  overageHours: number;
  overageKm: number;
  overageAmount: number;
  totalAmount: number | null;
  paymentStatus: string;
  paymentRef: string | null;
  paidAt: string | null;
  paymentReceivedAt: string | null;
}

export function useDriverRentalHistory() {
  return useQuery({
    queryKey: ["driver", "rentals", "history"],
    queryFn: () => api<{ rentals: RentalHistoryRow[] }>("/driver/rentals/history"),
    refetchInterval: useDriverPoll(20_000),
  });
}

export function useMarkRentalReceived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/received`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["driver", "rentals", "history"] });
      void qc.invalidateQueries({ queryKey: ["driver", "trips"] });
    },
  });
}

/** #16: Recent trips period. today | last 7 days | 8–14 days ago (IST). */
export type TripRange = "today" | "last7" | "prev7";

export interface DriverTripRide {
  id: string;
  type: string;
  status: string;
  pickupAddress: string;
  dropAddress: string;
  price: number | null;
  escortCharge: number | null;
  completedAt: string | null;
  createdAt: string;
  paymentStatus: string;
  paymentRef: string | null;
  paidAt: string | null;
  paymentReceivedAt: string | null;
}

/** Completed rides + rentals in the period, with trip / earnings totals (cancelled excluded). */
export function useDriverTrips(range: TripRange) {
  return useQuery({
    queryKey: ["driver", "trips", range],
    queryFn: () => api<{
      rides: DriverTripRide[];
      rentals: RentalHistoryRow[];
      summary: { trips: number; earnings: number };
    }>(`/driver/trips?range=${range}`),
    refetchInterval: useDriverPoll(60_000),
  });
}

/** Driver hides a broadcasting rental (persists across refresh, per-driver). */
export function useDismissRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/dismiss`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver", "rentals", "available"] }),
  });
}

/** Driver closes an accepted-but-unstarted rental as a customer no-show (half fare). */
export function useRentalNoShow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ ok: boolean; total: number }>(`/driver/rentals/${id}/no-show`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "rentals"] });
      qc.invalidateQueries({ queryKey: ["driver", "rentals", "history"] });
    },
  });
}

export function useSetRentalOptIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (optIn: boolean) =>
      api<{ rentalOptIn: boolean }>("/driver/rental-opt-in", { method: "POST", body: JSON.stringify({ optIn }) }),
    // Optimistically flip the toggle in the cached `me` payload so the Switch
    // reflects the new state instantly — without waiting for the refetch to
    // settle (which was leaving the toggle visually stale after a success).
    onMutate: async (optIn) => {
      await qc.cancelQueries({ queryKey: ["driver", "me"] });
      const prev = qc.getQueryData<DriverProfile>(["driver", "me"]);
      if (prev) qc.setQueryData<DriverProfile>(["driver", "me"], { ...prev, rentalOptIn: optIn });
      return { prev };
    },
    onError: (_e, _optIn, ctx) => {
      if (ctx?.prev) qc.setQueryData(["driver", "me"], ctx.prev);
    },
    // Trust the server's returned value, then reconcile with a refetch.
    onSuccess: (data) => {
      const prev = qc.getQueryData<DriverProfile>(["driver", "me"]);
      if (prev) qc.setQueryData<DriverProfile>(["driver", "me"], { ...prev, rentalOptIn: data.rentalOptIn });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["driver"] }),
  });
}

export function useAcceptRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/accept`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "rentals"] });
      qc.invalidateQueries({ queryKey: ["driverCredits"] });
    },
  });
}

// ── Rental Rides lifecycle (driver) ──
export function useRentalArrived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/arrived`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver", "rentals"] }),
  });
}

export function useStartRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, otp }: { id: string; otp: string }) =>
      api<{ startedAt: string }>(`/driver/rentals/${id}/start`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["driver", "rentals"] }),
  });
}

export function useAgreeRentalOverage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/agree-overage`, { method: "POST" }),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ["driver", "rentals"] });
      qc.invalidateQueries({ queryKey: ["rentalProgress", id] });
    },
  });
}

export function useCompleteRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, otp }: { id: string; otp: string }) =>
      api<{ total: number }>(`/driver/rentals/${id}/complete`, { method: "POST", body: JSON.stringify({ otp }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "rentals"] });
      qc.invalidateQueries({ queryKey: ["driverCredits"] });
    },
  });
}

/** Send a GPS breadcrumb for an in-progress rental (the odometer source). */
export function useLogRentalLocation() {
  return useMutation({
    mutationFn: ({ id, lat, lng }: { id: string; lat: number; lng: number }) =>
      api(`/driver/rentals/${id}/location`, { method: "POST", body: JSON.stringify({ lat, lng }) }),
  });
}

/** Live rental progress — polled. `role` picks the correct endpoint. */
export function useRentalProgress(id: string | undefined, role: "driver" | "supervisor", enabled = true) {
  return useQuery({
    queryKey: ["rentalProgress", id],
    queryFn: () => api<RentalProgress>(`/${role}/rentals/${id}/progress`),
    enabled: !!id && enabled,
    refetchInterval: 5_000,
    staleTime: 0,
  });
}

export function useReleaseRental() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/driver/rentals/${id}/release`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["driver", "rentals"] });
      qc.invalidateQueries({ queryKey: ["driverCredits"] });
    },
  });
}
