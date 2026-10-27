// lib/templates/starter.ts — what a new template opens with: a bilingual
// (English + Hindi) skeleton showing the tags and the fallback syntax.

export const STARTER = {
  name: '',
  subject: 'Invitation for {{contact.organisation|your institute}} | {{contact.organisation|आपके संस्थान}} के लिए आमंत्रण',
  htmlBody: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1f2937;line-height:1.6">
  <p>Dear {{contact.organisation|Team}},</p>
  <p>We would like to invite you to <strong>{{event.name}}</strong> at {{event.venue}} on {{event.startsAt}}.</p>
  <p><a href="{{rsvp_url}}">Reserve your place</a></p>

  <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">

  <p>नमस्ते {{contact.organisation|टीम}},</p>
  <p>हम आपको <strong>{{event.name}}</strong> में आमंत्रित करना चाहते हैं — स्थान: {{event.venue}}, समय: {{event.startsAt}}।</p>
  <p><a href="{{rsvp_url}}">अपना स्थान सुरक्षित करें</a></p>

  <p style="font-size:12px;color:#6b7280;margin-top:32px">
    <a href="{{unsubscribe_url}}">Unsubscribe / सदस्यता समाप्त करें</a>
  </p>
</div>`,
  textBody: `Dear {{contact.organisation|Team}},

We would like to invite you to {{event.name}} at {{event.venue}} on {{event.startsAt}}.

Reserve your place: {{rsvp_url}}

---

नमस्ते {{contact.organisation|टीम}},

हम आपको {{event.name}} में आमंत्रित करना चाहते हैं — स्थान: {{event.venue}}, समय: {{event.startsAt}}।

अपना स्थान सुरक्षित करें: {{rsvp_url}}

Unsubscribe / सदस्यता समाप्त करें: {{unsubscribe_url}}
`,
}
