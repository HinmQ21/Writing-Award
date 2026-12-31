import { hasImageSignature, IMAGE_TYPES, MAX_IMAGE_BYTES } from './scoring/types';
import type { TaskImage } from './scoring/types';
import { imageBucket, supabase } from './accounts/client';
import { createContext } from 'react';

export const PromptImageOwner = createContext<string | undefined>(undefined);

export function imageSource(image: TaskImage): string {
  return `data:${image.mime_type};base64,${image.data}`;
}

export async function readPromptImage(file: File): Promise<TaskImage> {
  const mime = IMAGE_TYPES.find(type => type === file.type);
  if (!mime || !file.size || file.size > MAX_IMAGE_BYTES) throw new Error('Choose a PNG, JPEG, or WebP image, up to 2 MB.');
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!hasImageSignature(header, mime)) throw new Error('The file contents do not match the image format. Choose another image.');
  const url = URL.createObjectURL(file);
  try {
    const preview = new Image();
    preview.src = url;
    await preview.decode();
  } catch {
    throw new Error('Could not open this image. Choose a valid PNG, JPEG, or WebP.');
  } finally {
    URL.revokeObjectURL(url);
  }
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the image. Please choose another file.'));
    reader.readAsDataURL(file);
  });
  return { mime_type: mime, data };
}

async function imageRequest<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('writing-award-images', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('images');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('images', mode);
      const request = operation(transaction.objectStore('images'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function uploadAccountImage(owner: string, id: string, image: TaskImage): Promise<void> {
  if (!supabase || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid image reference.');
  const bytes = Uint8Array.from(atob(image.data), value => value.charCodeAt(0));
  if (bytes.length > MAX_IMAGE_BYTES || !IMAGE_TYPES.includes(image.mime_type) || !hasImageSignature(bytes, image.mime_type)) {
    throw new Error('An attachment is invalid. Use a valid PNG, JPEG, or WebP up to 2 MB.');
  }
  const bucket = supabase.storage.from(imageBucket);
  const path = `${owner}/${id}`;
  const { error } = await bucket.upload(path, new Blob([bytes], { type: image.mime_type }), { upsert: false });
  if (!error) return;
  // A previous attempt may have uploaded the immutable file before committing the workspace.
  const existing = await loadPromptImage(id, owner).catch(() => undefined);
  if (existing?.mime_type !== image.mime_type || existing?.data !== image.data) throw error;
}

export async function storePromptImage(image: TaskImage, owner?: string): Promise<string> {
  const id = crypto.randomUUID();
  if (owner) await uploadAccountImage(owner, id, image);
  else await imageRequest('readwrite', store => store.put(image, id));
  return id;
}

export async function loadPromptImage(id: string, owner?: string): Promise<TaskImage | undefined> {
  if (owner) {
    if (!supabase || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return undefined;
    const { data, error } = await supabase.storage.from(imageBucket).download(`${owner}/${id}`);
    if (error) throw error;
    return readPromptImage(new File([data], id, { type: data.type }));
  }
  return imageRequest('readonly', store => store.get(id));
}

export async function deletePromptImage(id: string): Promise<void> {
  await imageRequest('readwrite', store => store.delete(id));
}

export async function clearPromptImages(): Promise<void> {
  await imageRequest('readwrite', store => store.clear());
}
