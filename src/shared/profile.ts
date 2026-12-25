/**
 * Bagian profil yang diisi sendiri oleh pemilik nomor punggung: bio, foto, dan izin tampil WhatsApp. Data lain tetap
 * dari sheet (directory.ts). Dilayani src/server di repo buku-angkatan-backend.
 */
export const PROFILE_PAGE_PATH = "/profil";

/** GET: profil semua orang. Hanya untuk akun yang sudah terverifikasi. */
export const API_PROFILES_PATH = "/api/profiles";
/** GET, PUT: profil milik sendiri. */
export const API_MY_PROFILE_PATH = "/api/me/profile";
/** PUT: ganti foto (FormData dengan satu berkas per ukuran). DELETE: hapus foto. */
export const API_MY_PHOTO_PATH = "/api/me/photo";
export const API_PHOTOS_PATH = "/api/photos";

export const BIO_MAX_LENGTH = 160;
/** Dihitung per huruf seperti di database, jadi satu emoji sederhana bernilai satu, bukan dua. */
export const bioLength = (bio: string): number => [...bio].length;

/** Sisi foto (persegi, JPEG): "besar" untuk profil, "kecil" untuk dinding nomor. Juga nama isian di FormData. */
export const PHOTO_SIZES = { besar: 512, kecil: 200 } as const;
export type PhotoSize = keyof typeof PHOTO_SIZES;

/** `photo` adalah ID foto, bukan alamat. ID berganti tiap foto diganti, jadi browser boleh menyimpan fotonya lama. */
export const photoUrl = (photo: string, size: PhotoSize): string => `${API_PHOTOS_PATH}/${photo}/${size}`;

export type Profile = {
  number: string;
  bio: string;
  photo: string | null;
  /** null bila pemiliknya tidak mengizinkan. */
  whatsappUrl: string | null;
};
export type ProfilesResponse = { profiles: Profile[] };

/** Isi PUT /api/me/profile. */
export type ProfileUpdate = { bio: string; showWhatsapp: boolean };
export type MyProfile = ProfileUpdate & { photo: string | null };
export type MyProfileResponse = { profile: MyProfile };
