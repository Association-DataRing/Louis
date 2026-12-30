import type { FormEvent } from "react";

/**
 * `<form {...submitForm(handler)}>` à la place de `<form action={handler}>` :
 * React remet le formulaire à zéro après une action, même refusée, et la saisie
 * est perdue. `method="post"` : envoyé avant le chargement du JavaScript, un
 * formulaire GET mettrait ses champs (clé, mot de passe) dans l'adresse.
 */
export function submitForm(handler: (formData: FormData) => void) {
  return {
    method: "post",
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const { submitter } = event.nativeEvent as SubmitEvent;
      handler(new FormData(event.currentTarget, submitter));
    },
  } as const;
}
