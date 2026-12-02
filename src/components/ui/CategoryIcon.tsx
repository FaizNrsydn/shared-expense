import {
  Briefcase,
  Car,
  Coffee,
  Film,
  Gamepad2,
  Heart,
  Home,
  Plane,
  Receipt,
  ShoppingBag,
  Tag,
  Utensils,
} from 'lucide-react';

export const CATEGORY_ICON_OPTIONS = [
  { value: 'utensils', label: 'Makan & Minum' },
  { value: 'car', label: 'Transportasi' },
  { value: 'shopping-bag', label: 'Belanja' },
  { value: 'receipt', label: 'Tagihan' },
  { value: 'film', label: 'Hiburan' },
  { value: 'plane', label: 'Perjalanan' },
  { value: 'coffee', label: 'Kopi & Kafe' },
  { value: 'home', label: 'Rumah Tangga' },
  { value: 'heart', label: 'Kesehatan' },
  { value: 'gamepad-2', label: 'Game' },
  { value: 'briefcase', label: 'Kerja' },
  { value: 'tag', label: 'Lainnya' },
] as const;

export function CategoryIcon({
  icon,
  className = 'h-4 w-4',
}: {
  icon: string;
  className?: string;
}) {
  switch (icon) {
    case 'utensils':
      return <Utensils className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'shopping-bag':
      return <ShoppingBag className={className} />;
    case 'receipt':
      return <Receipt className={className} />;
    case 'film':
      return <Film className={className} />;
    case 'plane':
      return <Plane className={className} />;
    case 'coffee':
      return <Coffee className={className} />;
    case 'home':
      return <Home className={className} />;
    case 'heart':
      return <Heart className={className} />;
    case 'gamepad-2':
      return <Gamepad2 className={className} />;
    case 'briefcase':
      return <Briefcase className={className} />;
    default:
      return <Tag className={className} />;
  }
}
