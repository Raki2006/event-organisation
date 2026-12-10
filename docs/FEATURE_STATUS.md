# Feature status

## Preserved and implemented
- Student/public registration
- Project, college, event, and lot-number management
- Owner, Registration Admin, Event Admin, and Viewer role permissions
- Cash and GPay payment-method tracking
- Check-in and attendance tracking
- Preliminary quiz rounds, submissions, scoring, and shortlisting
- Undo/redo project history
- Local SQLite and optional Turso database support
- CSV and browser-based export tools

## Not implemented as an external payment service
The application records `CASH` or `GPAY` as payment methods and does not contain Razorpay, Stripe, PayPal, UPI checkout, webhook, or server-side payment verification integration.

Before accepting paid online registrations, an external payment provider must be integrated and verified on the server. Do not present GPay tracking as proof of payment.

## Before production use
- Change or create a strong owner password on first setup.
- Add HTTPS and a production host.
- Protect participant/admin data with appropriate backup and access controls.
- Back up `data/events.db` or use Turso for cloud storage.
- Review and test all role permissions before granting users access.
