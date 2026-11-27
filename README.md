# Fixly

Fixly is a bidding-based marketplace for home maintenance services.

## Project Overview

Fixly connects customers with verified service providers and allows customers to receive and compare multiple bids for their service requests.

## Technology Stack

### Web Application
- React
- Vite

### Mobile Application
- React Native
- Expo

### Backend
- Node.js
- Express.js

### Database
- PostgreSQL

### Real-Time Communication
- Socket.IO

### Maps
- Leaflet/OpenStreetMap or Google Maps API

### File Storage
- Cloudinary / S3-compatible storage

## Project Structure

```text
Fixly/
├── Backend/
├── Frontend/
│   └── Fixly-Client/
├── .gitignore
└── README.md
```

## Admin provider activity monitoring

The backend provides audited Admin reads for provider summaries, bids and jobs. The [Feature 5 guide](Backend/docs/Module-4.2-Service-Provider-Management/Feature-05-Provider-Activity-Monitoring.md) covers inclusive Karachi reporting dates, permissions, deployment and rollback.
