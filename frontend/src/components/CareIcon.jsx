const paths = {
  calendar: 'M5 5h14v15H5z M8 3v4m8-4v4M5 10h14m-11 4h3',
  queue: 'M3 6h3m3 0h12M3 12h3m3 0h9M3 18h3m3 0h6',
  record: 'M6 3h9l4 4v14H6z M14 3v5h5M9 12h7m-7 4h6',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  search: 'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  hospital: 'M4 21V6h6V3h5v3h5v15H4z M9 11h6m-3-3v6m-2 7v-4h4v4'
};

export default function CareIcon({ name }) {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
