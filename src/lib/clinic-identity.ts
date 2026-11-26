export interface ClinicIdentity {
  name: string;
  address: string;
  phone: string;
  email: string | null;
  logo: string | null;
}
export interface ClinicIdentityResponse {
  clinic: ClinicIdentity;
  doctor: { qualification: string | null; licenseNumber: string } | null;
}
