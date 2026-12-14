import { Link } from 'react-router-dom';

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><i /><i /></span>;
}

export default function Brand() {
  return <Link to="/" className="brand"><BrandMark />CareSync</Link>;
}
