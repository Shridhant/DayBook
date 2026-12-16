"use client";

import { MessageCircle, Phone } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { LocationContact } from "@/lib/locations";
import { pauseLength, type OnlinePause } from "@/lib/pause";
import { telLink, whatsappLink } from "@/lib/site";
import type { DateKey } from "@/lib/time";

/** Online booking is paused (AGENTS.md §7): for how long, and how to book instead. `studio`: named when the salon has several. */
export function PausedNotice({ pause, contact, studio, today, className }: { pause: OnlinePause; contact: LocationContact; studio?: string; today: DateKey; className?: string }) {
  const tel = telLink(contact.phone);
  const whatsapp = whatsappLink(`Hi! I'd like to book an appointment${studio ? ` at ${studio}` : ""}.`, contact.whatsapp);
  return (
    <Alert tone="warning" className={className} title={`Online booking is paused${studio ? ` at ${studio}` : ""} ${pauseLength(pause, today)}`}>
      {pause.until === null ? "Please contact us and we'll book you in." : "You can book a later day here, or contact us to come sooner."}
      {(tel || whatsapp) && (
        <span className="mt-3 flex flex-wrap gap-2">
          {tel && (
            <Button asChild size="pub-sm">
              <a href={tel}>
                <Phone /> Call us
              </a>
            </Button>
          )}
          {whatsapp && (
            <Button asChild size="pub-sm">
              <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                <MessageCircle /> WhatsApp us
              </a>
            </Button>
          )}
        </span>
      )}
    </Alert>
  );
}
