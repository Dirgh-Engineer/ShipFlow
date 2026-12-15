import "./style.css";
export const metadata = {
  robots: { index: false, follow: false },
  title: "ShipFlow | Shipping workspace",
  description: "Prepare Shopify orders for carrier spreadsheets.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
