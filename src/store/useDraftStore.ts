import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { MAX_PRODUCT_PHOTOS } from '@/domain/product';
import { createSafeAsyncStorage } from '@/lib/secureAuthStorage';
import type { DraftPhoto, ProductCategory, ProductCondition } from '@/types/product';

const DRAFT_STORAGE_KEY = 'posta_ai_product_draft';

export interface DraftState {
  nome: string;
  condicao: ProductCondition;
  categoria: ProductCategory;
  price: string;
  notes: string;
  photos: DraftPhoto[];

  setNome: (nome: string) => void;
  setCondicao: (condicao: ProductCondition) => void;
  setCategoria: (categoria: ProductCategory) => void;
  setPrice: (price: string) => void;
  setNotes: (notes: string) => void;
  addPhotos: (newPhotos: DraftPhoto[]) => void;
  removePhoto: (id: string) => void;
  clearDraft: () => void;
}

const initialState = {
  nome: '',
  condicao: 'usado' as ProductCondition,
  categoria: 'diversos' as ProductCategory,
  price: '',
  notes: '',
  photos: [] as DraftPhoto[],
};

export const useDraftStore = create<DraftState>()(
  persist(
    (set) => ({
      ...initialState,

      setNome: (nome: string) => set({ nome }),
      setCondicao: (condicao: ProductCondition) => set({ condicao }),
      setCategoria: (categoria: ProductCategory) => set({ categoria }),
      setPrice: (price: string) => set({ price }),
      setNotes: (notes: string) => set({ notes }),
      addPhotos: (newPhotos: DraftPhoto[]) =>
        set((state) => {
          const existingUris = new Set(state.photos.map((p) => p.uri));
          const uniqueNewPhotos = newPhotos.filter((p) => !existingUris.has(p.uri));
          return {
            photos: [...state.photos, ...uniqueNewPhotos].slice(0, MAX_PRODUCT_PHOTOS),
          };
        }),
      removePhoto: (id: string) =>
        set((state) => ({
          photos: state.photos.filter((photo) => photo.id !== id),
        })),
      clearDraft: () => set(initialState),
    }),
    {
      name: DRAFT_STORAGE_KEY,
      storage: createJSONStorage(() => createSafeAsyncStorage()),
    }
  )
);
