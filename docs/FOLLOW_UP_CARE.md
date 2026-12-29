# Follow-up visits

Only the treating doctor can enter a return interval and instructions for an individual attended visit. A lab item may be linked for review. This does not interpret the result or block unrelated services. A partial unique index permits one active plan per source appointment. A change can cancel and replace an awaiting plan, preserving its history. The UI supports cancellation and creation separately.

```mermaid
stateDiagram-v2
 [*] --> awaiting
 awaiting --> booked : confirmed appointment
 awaiting --> cancelled : doctor cancellation
 awaiting --> missed : window ended
 booked --> awaiting : visit cancelled within window
 booked --> booked : eligible rescheduling accepted
 booked --> completed : consultation completed
 booked --> missed : absence or late cancellation
```

Follow-up booking uses the existing appointments endpoint with follow_plan. The service validates patient, hospital, doctor, individual visit and clinician window inside the original transaction. Invalid links roll back the appointment. The normal patient dashboard controls cancellation and rescheduling. A replacement offer outside the plan requires clinician review. Completion only records visit status.

A plan queues an in-app update, a booking reminder at 08:00 IST on the first date and a missed-window check at the start of the next day after the end date. Preferences apply to due and missed reminders. The existing appointment reminders are separate. Job keys suppress duplicates. The worker reloads plan state before reminder delivery and retries through the existing persistent processor. Booking cancels the due job. Reopening after cancellation does not regenerate a consumed reminder. A booked visit needs a recorded completion or no-show. No autonomous clinical outcome is inferred.

## Integrated care verification

Migration 011 completes pending plan, due and missed jobs on completion, cancellation or closure. A linked browser journey books tomorrow, advances a fixture clock, checks in the same patient, completes the visit and verifies both timeline entries and zero pending care notices. Replacing a plan retains its source and replacement link and the cancellation reason in the event history.
