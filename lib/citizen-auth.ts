/**
 * [CORE LIBRARY / BACKEND] Otentikasi Warga, JWT Citizen & Hashing NIK
 * Penanganan verifikasi token JWT warga, hashing NIK SHA-256, dan ekstraksi sesi warga dari cookie.
 */

import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createHash } from "crypto";
import { query } from "@/lib/db";

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error("JWT_SECRET is required");
const SECRET: string = JWT_SECRET;
const TOKEN_TTL = "24h";

export interface CitizenSession {
  id: string;
  phone: string;
  nama: string;
  residentId: string;
  nik?: string;
  gender?: string;
  address?: string;
  occupation?: string;
  birthDate?: string;
  birthPlace?: string;
  statusKeluarga?: string;
  statusPenduduk?: string;
  agama?: string;
  education?: string;
}

export function hashNik(nik: string): string {
  return createHash("sha256").update(nik.trim()).digest("hex");
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  return bcrypt.compare(plain, hash);
}

export function signCitizenToken(payload: { cid: string; phone: string }): string {
  return jwt.sign({ ...payload, role: "warga" }, SECRET, { expiresIn: TOKEN_TTL });
}

function verifyCitizenToken(token: string): { cid: string; phone: string; role: string } | null {
  try {
    const decoded = jwt.verify(token, SECRET) as { cid: string; phone: string; role: string };
    if (decoded.role !== "warga") return null;
    return decoded;
  } catch {
    return null;
  }
}

export function getCitizenTokenFromRequest(req: Request): string | null {
  const cookies = req.headers.get("cookie") || "";
  const match = cookies.match(/(?:^|;\s*)smartvil_citizen=([^;]+)/);
  return match ? match[1] : null;
}

export async function getCitizenSession(req: Request): Promise<CitizenSession | null> {
  const token = getCitizenTokenFromRequest(req);
  if (!token) return null;
  const payload = verifyCitizenToken(token);
  if (!payload) return null;
  const rows = await query<Record<string, unknown>[]>(
    `SELECT ca.id, ca.phone, ca.nama, ca.resident_id, ca.profile_data,
            r.nik, r.gender, r.address, r.occupation, r.birth_date, r.birth_place,
            r.status_keluarga, r.status_penduduk, r.agama, r.education
     FROM citizen_accounts ca
     LEFT JOIN residents r ON ca.resident_id = r.id
     WHERE ca.id = ? LIMIT 1`,
    [payload.cid]
  );
  const row = rows[0];
  if (!row) return null;

  // Fallback ke profile_data jika warga belum terhubung ke tabel residents
  let pd: Record<string, string> = {};
  if (!row.resident_id && row.profile_data) {
    try {
      pd = typeof row.profile_data === "string"
        ? JSON.parse(row.profile_data)
        : (row.profile_data as Record<string, string>);
    } catch { pd = {}; }
  }

  let formattedBirthDate = "";
  const rawBirthDate = row.birth_date || pd.birthDate;
  if (rawBirthDate) {
    if (rawBirthDate instanceof Date) {
      formattedBirthDate = rawBirthDate.toISOString().split("T")[0];
    } else {
      formattedBirthDate = String(rawBirthDate).slice(0, 10);
    }
  }

  return {
    id: String(row.id),
    phone: String(row.phone),
    nama: String(row.nama),
    residentId: String(row.resident_id || ""),
    nik: String(row.nik || pd.nik || ""),
    gender: String(row.gender || pd.gender || ""),
    address: String(row.address || pd.address || ""),
    occupation: String(row.occupation || pd.occupation || ""),
    birthDate: formattedBirthDate,
    birthPlace: String(row.birth_place || pd.birthPlace || ""),
    statusKeluarga: String(row.status_keluarga || pd.statusKeluarga || ""),
    statusPenduduk: String(row.status_penduduk || pd.statusPenduduk || ""),
    agama: String(row.agama || pd.agama || ""),
    education: String(row.education || pd.education || ""),
  };
}
