# Task 5: FleetFlow - Logistics and Fleet Management

Run: `node server.js` and open http://localhost:3005

## Features

- **Admin:** create and assign shipments, manage drivers, vehicles and warehouses, analytics
- **Driver:** phone-friendly list of deliveries, update location and status
- **Customer:** track a shipment with its tracking code (no login). The page refreshes every 5 seconds

Locations are typed by the driver. There is no GPS or map. Live updates use polling, not WebSockets.

To try tracking: log in as admin, copy a tracking code from the Shipments tab, log out, and open Track shipment.

## Demo accounts

| Role | Email | Password |
|------|-------|----------|
| Admin | admin@fleet.com | admin123 |
| Driver | mani@fleet.com | driver123 |
| Driver | ramesh@fleet.com | driver123 |

## Database tables

`users`, `warehouses`, `vehicles`, `shipments`, `updates`
