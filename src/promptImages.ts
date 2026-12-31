import { hasImageSignature, IMAGE_TYPES, MAX_IMAGE_BYTES } from './scoring/types';
import type { TaskImage } from './scoring/types';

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

export async function storePromptImage(image: TaskImage): Promise<string> {
  const id = crypto.randomUUID();
  await imageRequest('readwrite', store => store.put(image, id));
  return id;
}

export function loadPromptImage(id: string): Promise<TaskImage | undefined> {
  return imageRequest('readonly', store => store.get(id));
}

export async function deletePromptImage(id: string): Promise<void> {
  await imageRequest('readwrite', store => store.delete(id));
}

export async function clearPromptImages(): Promise<void> {
  await imageRequest('readwrite', store => store.clear());
}
