# Fictional doctor directory

[Patient-flow mode](PATIENT_FLOW.md) preserves the expanded directory and adds fictional coordinates and clinic activity. Recommendations use exact specialty aliases, district address, available times and online capacity. No external map service is required.

The optional demo expansion adds 104 fictional doctors and eight fictional hospitals to a newly seeded disposable database. The result has 110 doctors across 10 hospitals. The expansion command can run again without duplicating records. It verifies the standard synthetic seed and refuses production mode.

From the repository root in PowerShell:

```powershell
npm.cmd ci --prefix backend
if ($LASTEXITCODE) { throw 'Backend install failed' }
npm.cmd ci --prefix frontend
if ($LASTEXITCODE) { throw 'Frontend install failed' }
npm.cmd run build --prefix frontend
if ($LASTEXITCODE) { throw 'Build failed' }
$env:NODE_ENV = 'development'
$env:CARESYNC_DB_PATH = Join-Path ([IO.Path]::GetTempPath()) ('caresync-directory-' + [guid]::NewGuid().ToString('N') + '.db')
npm.cmd run seed --prefix backend
if ($LASTEXITCODE) { throw 'Seed failed' }
node backend/scripts/expand-demo-directory.cjs
if ($LASTEXITCODE) { throw 'Expansion failed' }
node -e "require('./backend/server').createApp({dbPath:process.env.CARESYNC_DB_PATH,startJobs:true}).listen(5000,'127.0.0.1')"
```

Open [the directory](http://127.0.0.1:5000/doctors). The built frontend and API share one loopback server. Stop with Ctrl+C. This creates a new disposable file each time. Never point the seed or expansion at your existing application file. To reopen the demo in the same terminal, repeat only the final Node command. Use the [demo accounts](DEMO_GUIDE.md).

Select a formal specialty to avoid partial matches such as Urology inside Neurology. Search by name or care description, and use **Apply filters** after entering a location or time. Online capacity is a daily count. An exact time search additionally checks the schedule. Booking rechecks availability.

Public pages offer English and Tamil. Patients can change their preference in Hospital Hub. The interface uses “queue number”, “appointment times” and “waiting list”. Clinical notes, some server messages and stored content can remain in their original language. The interface does not provide a diagnosis. See [verification and performance](TESTING.md).

Find a Doctor accepts doctor names, formal specialties and descriptions such as "heart health". Hospital, department, formal specialty, location, date and available time filters can be combined. Results show capacity calculated by the existing schedule service for the selected date. The booking page displays actual available appointment times.

The directory covers general medicine, paediatrics, obstetrics and gynaecology, orthopaedics, dermatology, cardiology, ENT, ophthalmology, neurology, dentistry, psychiatry, pulmonology, urology and gastroenterology. District hospitals offer selected common services. Medical college hospitals have broader coverage. Doctor names and addresses in the expanded set are fictional. The doctor schema has no qualification or spoken-language fields, so those details are omitted from profiles and filters.

| Specialty | Doctors | Specialty | Doctors |
| --- | ---: | --- | ---: |
| General Medicine | 15 | Paediatrics | 14 |
| Obstetrics and Gynaecology | 11 | Orthopaedics | 9 |
| Dermatology | 10 | Cardiology | 5 |
| ENT | 8 | Ophthalmology | 9 |
| Neurology | 4 | Dentistry | 8 |
| Psychiatry | 4 | Pulmonology | 4 |
| Urology | 4 | Gastroenterology | 5 |

The standard Tambaram and Chengalpattu hospitals have 15 and 13 doctors after expansion. Demo hospitals 01 and 02 have 11 each. Demo hospitals 03–08 have 10 each.

## Synthetic screenshots

| View | Capture |
| --- | --- |
| Full directory | [110 doctor results](screenshots/directory/all-doctors.jpg) |
| Specialty filter | [Heart care](screenshots/directory/heart-specialty.jpg) |
| Profile cards | [Doctor cards](screenshots/directory/doctor-cards.jpg) |
| Booking | [Appointment form](screenshots/directory/booking.jpg) |
| Mobile | [390-pixel search](screenshots/directory/mobile-search.jpg) |
| Tamil | [Tamil directory](screenshots/directory/tamil-search.jpg) |
