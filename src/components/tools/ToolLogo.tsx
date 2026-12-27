import { toolBrand } from '@/lib/toolBrand';
import type { ReactNode } from 'react';
import type { CatalogTool } from '@/lib/toolCatalog';

const FILES = import.meta.glob<string>('/src/assets/brands/*.svg', { eager: true, query: '?url', import: 'default' });

/** Logo oficial da marca. Fundo branco fixo: parte deles é preta e sumiria no tema escuro. */
export function ToolLogo({ tool }: { tool: CatalogTool }) {
  const brand = toolBrand(tool);
  return brand ? <LogoBox><BrandImage brand={brand} /></LogoBox> : null;
}

export const BrandImage = ({ brand }: { brand: string }) => <img src={FILES[`/src/assets/brands/${brand}.svg`]} alt="" className="w-5 h-5 object-contain" />;
export const LogoBox = ({ children }: { children: ReactNode }) => (
  <span className="w-8 h-8 rounded-lg bg-white border border-default flex items-center justify-center shrink-0 overflow-hidden">{children}</span>
);
