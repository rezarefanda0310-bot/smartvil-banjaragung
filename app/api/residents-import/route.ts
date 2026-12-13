/**
 * [BACKEND API] Import Data Penduduk dari CSV/Excel
 * Endpoint menerima file CSV atau Excel, parsing, validasi, lalu insert ke tabel residents.
 */

import { NextRequest, NextResponse } from "next/server";
import { getSessionProfile } from "@/lib/auth-server";
import { query } from "@/lib/db";
import { randomUUID } from "crypto";

// Mapping nama kolom fleksibel ke field database
const COLUMN_MAP: Record<string, string> = {
  // NIK
  "nik": "nik", "no ktp": "nik", "no. ktp": "nik", "nomor ktp": "nik",
  "nomor induk kependudukan": "nik",
  // Nama
  "nama": "nama", "nama lengkap": "nama", "name": "nama",
  // Gender
  "gender": "gender", "jenis kelamin": "gender", "sex": "gender",
  "jk": "gender",
  // Tanggal lahir
  "tanggal lahir": "birth_date", "tgl lahir": "birth_date",
  "birth date": "birth_date", "birth_date": "birth_date",
  "tgl_lahir": "birth_date",
  // Tempat lahir
  "tempat lahir": "birth_place", "birth place": "birth_place",
  "birth_place": "birth_place", "tmpat lahir": "birth_place",
  // Agama
  "agama": "agama", "religion": "agama",
  // Pendidikan
  "pendidikan": "education", "pendidikan terakhir": "education",
  "education": "education", "jenjang pendidikan": "education",
  // Pekerjaan
  "pekerjaan": "occupation", "occupation": "occupation",
  "profesi": "occupation", "mata pencaharian": "occupation",
  // Alamat
  "alamat": "address", "address": "address", "domisili": "address",
  "alamat lengkap": "address",
  // Status keluarga
  "status keluarga": "status_keluarga", "status_keluarga": "status_keluarga",
  "hubungan keluarga": "status_keluarga", "status hubungan": "status_keluarga",
  // Status penduduk
  "status penduduk": "status_penduduk", "status_penduduk": "status_penduduk",
  "status": "status_penduduk",
};

function normalizeHeader(h: string): string {
  return h.toLowerCase().trim().replace(/\s+/g, " ");
}

function normalizeGender(val: string): string {
  const v = val.toLowerCase().trim();
  if (v === "l" || v === "laki" || v === "laki-laki" || v === "male" || v === "pria") return "Laki-laki";
  if (v === "p" || v === "perempuan" || v === "female" || v === "wanita") return "Perempuan";
  return val;
}

function normalizeDate(val: string): string | null {
  if (!val || val.trim() === "" || val === "-") return null;
  const v = val.trim();

  // Format DD/MM/YYYY atau DD-MM-YYYY
  const dmy = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2,"0")}-${dmy[1].padStart(2,"0")}`;

  // Format YYYY-MM-DD atau YYYY/MM/DD
  const ymd = v.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) return `${ymd[1]}-${ymd[2].padStart(2,"0")}-${ymd[3].padStart(2,"0")}`;

  // Excel serial number
  const serial = Number(v);
  if (!isNaN(serial) && serial > 1000) {
    const date = new Date((serial - 25569) * 86400 * 1000);
    if (!isNaN(date.getTime())) {
      return date.toISOString().split("T")[0];
    }
  }

  return null;
}

function normalizeEducation(val: string): string {
  const v = val.toLowerCase().trim();
  if (v.includes("tidak") || v.includes("belum sekolah") || v === "-" || v === "") return "Tidak/Belum Sekolah";
  if (v === "sd" || v.includes("sekolah dasar") || v.includes("sd/")) return "SD/Sederajat";
  if (v === "smp" || v === "sltp" || v.includes("sekolah menengah pertama") || v.includes("smp/")) return "SMP/Sederajat";
  if (v === "sma" || v === "slta" || v === "smk" || v.includes("sekolah menengah") || v.includes("sma/") || v.includes("smk/")) return "SMA/SMK/Sederajat";
  if (v === "d1" || v === "d2" || v === "d3" || v.includes("diploma") || v.includes("akademi")) return "Diploma (D1-D3)";
  if (v === "s1" || v === "s-1" || v.includes("sarjana") && !v.includes("muda") && !v.includes("s2") && !v.includes("s3")) return "Sarjana (S1)";
  if (v === "s2" || v === "s-2" || v.includes("magister") || v.includes("master")) return "Magister (S2)";
  if (v === "s3" || v === "s-3" || v.includes("doktor")) return "Doktor (S3)";
  return val;
}

function normalizeStatusKeluarga(val: string): string {
  const v = val.toLowerCase().trim();
  if (v.includes("kepala") || v === "kk") return "Kepala Keluarga";
  if (v === "istri" || v === "ibu" || v.includes("isteri")) return "Istri";
  if (v === "anak") return "Anak";
  if (v.includes("orang tua") || v.includes("mertua")) return "Orang Tua/Mertua";
  if (v.includes("famili") || v.includes("kerabat") || v.includes("lain")) return "Famili Lain";
  return val || "Anak";
}

function parseCSV(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];

  // Deteksi delimiter (koma atau titik koma)
  const firstLine = lines[0];
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";

  const parseRow = (line: string): string[] => {
    const cols: string[] = [];
    let cur = "", inQuote = false;
    for (const ch of line) {
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === delimiter && !inQuote) { cols.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = parseRow(lines[0]).map(normalizeHeader);
  return lines.slice(1).map(line => {
    const cols = parseRow(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => { row[h] = cols[i] || ""; });
    return row;
  }).filter(row => Object.values(row).some(v => v.trim()));
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionProfile(req);
    if (!session) return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const mode = String(formData.get("mode") || "append"); // "append" atau "replace"

    if (!file) return NextResponse.json({ error: "File tidak ditemukan." }, { status: 400 });

    const fileName = file.name.toLowerCase();
    const isExcel = fileName.endsWith(".xlsx") || fileName.endsWith(".xls");
    const isCSV = fileName.endsWith(".csv");

    if (!isExcel && !isCSV) {
      return NextResponse.json({ error: "Format file tidak didukung. Gunakan .csv atau .xlsx" }, { status: 400 });
    }

    let rows: Record<string, string>[] = [];

    if (isCSV) {
      const text = await file.text();
      rows = parseCSV(text);
    } else {
      // Parse Excel menggunakan xlsx
      const { read, utils } = await import("xlsx");
      const buf = await file.arrayBuffer();
      const wb = read(buf, { type: "array", cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = utils.sheet_to_json<unknown>(ws, { header: 1, defval: "" }) as unknown[][];

      if (rawRows.length < 2) return NextResponse.json({ error: "File kosong atau tidak ada data." }, { status: 400 });

      const headers = (rawRows[0] as unknown[]).map(h => normalizeHeader(String(h)));
      rows = rawRows.slice(1).map(cols => {
        const colArr = cols as unknown[];
        const row: Record<string, string> = {};
        headers.forEach((h, i) => {
          const val = colArr[i];
          if (val instanceof Date) {
            row[h] = val.toISOString().split("T")[0];
          } else {
            row[h] = String(val ?? "").trim();
          }
        });
        return row;
      }).filter(row => Object.values(row).some(v => v.trim()));
    }

    if (rows.length === 0) {
      return NextResponse.json({ error: "Tidak ada data yang dapat dibaca dari file." }, { status: 400 });
    }

    // Map header ke field database
    const fieldMap: Record<string, string> = {};
    const firstRow = rows[0];
    for (const header of Object.keys(firstRow)) {
      const norm = normalizeHeader(header);
      if (COLUMN_MAP[norm]) fieldMap[header] = COLUMN_MAP[norm];
    }

    if (!fieldMap[Object.keys(fieldMap).find(k => fieldMap[k] === "nama") || ""] &&
        !Object.values(fieldMap).includes("nama")) {
      return NextResponse.json({
        error: "Kolom 'Nama' tidak ditemukan. Pastikan file memiliki kolom nama.",
        headers: Object.keys(firstRow),
      }, { status: 400 });
    }

    // Proses mode replace
    if (mode === "replace") {
      await query("DELETE FROM residents");
    }

    let inserted = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        // Map kolom
        const mapped: Record<string, string> = {};
        for (const [header, field] of Object.entries(fieldMap)) {
          mapped[field] = row[header] || "";
        }

        const nama = mapped["nama"]?.trim();
        if (!nama) { skipped++; continue; }

        const nik = mapped["nik"]?.replace(/\D/g, "").trim() || "";
        const gender = normalizeGender(mapped["gender"] || "");
        const birthDate = normalizeDate(mapped["birth_date"] || "");
        const birthPlace = mapped["birth_place"]?.trim() || "";
        const agama = mapped["agama"]?.trim() || "Islam";
        const education = normalizeEducation(mapped["education"] || "");
        const occupation = mapped["occupation"]?.trim() || "";
        const address = mapped["address"]?.trim() || "";
        const statusKeluarga = normalizeStatusKeluarga(mapped["status_keluarga"] || "");
        const statusPenduduk = mapped["status_penduduk"]?.trim() || "Tetap";
        const status = statusKeluarga === "Kepala Keluarga" ? "Kepala Keluarga" : statusPenduduk;

        // Cek duplikat NIK jika ada
        if (nik && nik.length === 16) {
          const existing = await query<Record<string, unknown>[]>(
            "SELECT id FROM residents WHERE nik = ? LIMIT 1", [nik]
          );
          if (existing.length > 0) { skipped++; continue; }
        }

        await query(
          `INSERT INTO residents (id, nik, nama, gender, address, occupation, birth_date, birth_place, status, status_keluarga, status_penduduk, agama, education)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), nik, nama, gender, address, occupation, birthDate, birthPlace, status, statusKeluarga, statusPenduduk, agama, education]
        );
        inserted++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Baris ${i + 2}: ${msg}`);
        skipped++;
      }
    }

    return NextResponse.json({
      ok: true,
      inserted,
      skipped,
      total: rows.length,
      errors: errors.slice(0, 10), // max 10 error ditampilkan
    });
  } catch (err) {
    console.error("Import residents error:", err);
    return NextResponse.json({ error: "Gagal memproses file." }, { status: 500 });
  }
}
