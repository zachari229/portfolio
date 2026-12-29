// ============================================================
//  gz-admin.js : page d'administration du portfolio
//  La sécurité est assurée par Supabase : sans connexion valide,
//  la base refuse toute lecture privée et toute modification.
// ============================================================
(async function () {
  const $ = (id) => document.getElementById(id);

  if (!window.supabase) {
    message("Connexion au service impossible. Vérifiez votre réseau.", true);
    return;
  }

  const db = window.supabase.createClient(
    "https://oqmpjnmdjtojbbdvgjac.supabase.co",
    "sb_publishable_yfhMp1K3qFeyyjmyuAbtAg_iFb5rVoP",
    { auth: { storage: window.sessionStorage } }, // déconnexion à la fermeture de l'onglet
  );
  const images = db.storage.from("projets");
  const fichiersCv = db.storage.from("cv");
  const NOM_CV = "CV_Zachari_Gandekon.pdf"; // même nom à chaque envoi : le nouveau remplace l'ancien

  let projets = [];
  let experiences = [];
  let temoignages = [];
  let enEdition = null; // élément modifié, ou null pour un ajout

  // ─── Outils ──────────────────────────────────────────────
  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function message(texte, erreur = false) {
    const m = $("message");
    m.textContent = texte;
    m.className = `message visible${erreur ? " ko" : ""}`;
    clearTimeout(m.minuteur);
    m.minuteur = setTimeout(() => m.classList.remove("visible"), 4500);
  }

  function traduire(error) {
    console.error(error);
    if (
      ["PGRST202", "PGRST204", "PGRST205", "42P01"].includes(error.code) ||
      error.message === "Bucket not found"
    ) {
      return "La base n'est pas encore préparée : lancez le fichier supabase.sql dans Supabase.";
    }
    if (error.code === "42501" || error.code === "PGRST301") {
      return "Accès refusé. Reconnectez-vous.";
    }
    return "L'opération a échoué. Vérifiez votre réseau et réessayez.";
  }

  // Renvoie les données, ou lance une erreur lisible
  async function executer(requete) {
    const { data, error } = await requete;
    if (error) throw new Error(traduire(error));
    return data;
  }

  function vide(texte) {
    return `<p class="vide">${esc(texte)}</p>`;
  }

  function confirmer(question) {
    const d = $("dialogue-confirmer");
    $("question").textContent = question;
    d.returnValue = "";
    d.showModal();
    return new Promise((ok) => {
      d.addEventListener("close", () => ok(d.returnValue === "oui"), {
        once: true,
      });
    });
  }
  $("confirmer-oui").addEventListener("click", () =>
    $("dialogue-confirmer").close("oui"),
  );
  document.querySelectorAll("[data-fermer]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close()),
  );

  // Envoi d'un formulaire : bouton bloqué, erreur affichée dans la fenêtre
  function surEnvoi(form, action) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const bouton = form.querySelector("[type=submit]");
      const zone = form.querySelector(".erreur");
      zone.textContent = "";
      bouton.disabled = true;
      try {
        await action(form.elements);
      } catch (err) {
        zone.textContent = err.message;
      } finally {
        bouton.disabled = false;
      }
    });
  }

  // Clic sur un bouton d'une liste : data-action + data-id
  function surActions(liste, actions) {
    liste.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-action]");
      if (!b) return;
      b.disabled = true;
      try {
        await actions[b.dataset.action](b.dataset.id);
      } catch (err) {
        message(err.message, true);
      } finally {
        b.disabled = false;
      }
    });
  }

  const bouton = (action, id, texte, classe = "") =>
    `<button class="btn discret-btn ${classe}" data-action="${action}" data-id="${esc(id)}">${texte}</button>`;

  // ─── Connexion ───────────────────────────────────────────
  async function ouvrir() {
    const autorise = await executer(db.rpc("est_admin"));
    if (!autorise) {
      await db.auth.signOut();
      throw new Error("Ce compte n'est pas administrateur.");
    }
    localStorage.setItem("gz_ne_pas_compter", "1");
    $("connexion").hidden = true;
    $("admin").hidden = false;
    afficherSection();
  }

  surEnvoi($("form-connexion"), async (champs) => {
    const { error } = await db.auth.signInWithPassword({
      email: champs.email.value.trim(),
      password: champs.motdepasse.value,
    });
    if (error) {
      throw new Error(
        error.code === "invalid_credentials"
          ? "E-mail ou mot de passe incorrect."
          : error.status === 429
            ? "Trop d'essais. Patientez quelques minutes."
            : "Connexion impossible pour le moment. Réessayez.",
      );
    }
    await ouvrir();
    champs.motdepasse.value = "";
  });

  $("deconnexion").addEventListener("click", async () => {
    await db.auth.signOut();
    location.reload();
  });

  // ─── Navigation ──────────────────────────────────────────
  const sections = {
    projets: chargerProjets,
    cv: chargerCv,
    visites: chargerVisites,
    temoignages: chargerTemoignages,
  };

  async function afficherSection() {
    const nom = sections[location.hash.slice(1)]
      ? location.hash.slice(1)
      : "projets";
    for (const s of Object.keys(sections)) $(`section-${s}`).hidden = s !== nom;
    document.querySelectorAll("[data-section]").forEach((b) => {
      if (b.dataset.section === nom) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    try {
      await sections[nom]();
    } catch (err) {
      message(err.message, true);
    }
  }
  document.querySelectorAll("[data-section]").forEach((b) =>
    b.addEventListener("click", () => (location.hash = b.dataset.section)),
  );
  window.addEventListener("hashchange", () => {
    if (!$("admin").hidden) afficherSection();
  });

  // ─── Projets ─────────────────────────────────────────────
  const LIMITE_DESCRIPTION = 100; // même longueur pour toutes les cartes
  const nomsAvancement = { fini: "En ligne", en_cours: "En cours" };
  const nomsType = {
    client: "Projet client",
    personnel: "Projet personnel",
    entreprise: "Projet d'entreprise",
  };

  function compterDescription() {
    const n = $("form-projet").elements.description.value.length;
    $("compteur").textContent = `${n} / ${LIMITE_DESCRIPTION} caractères`;
  }
  $("form-projet").elements.description.addEventListener("input", compterDescription);

  const urlImage = (chemin) => images.getPublicUrl(chemin).data.publicUrl;

  const fleche = (action, p, sens, texte, inactif) =>
    `<button class="btn discret-btn fleche" data-action="${action}" data-id="${esc(p.id)}" aria-label="${texte} ${esc(p.titre)}" title="${texte}" ${inactif ? "disabled" : ""}><i class="fa-solid fa-arrow-${sens}"></i></button>`;

  async function chargerProjets() {
    projets = await executer(
      db
        .from("projets")
        .select("*")
        .order("position")
        .order("created_at", { ascending: false }),
    );
    $("liste-projets").innerHTML = projets.length
      ? projets
          .map((p, i) => {
            const visible = p.statut === "publie";
            return `<article class="ligne ${p.image ? "avec-image" : ""}">
              ${p.image ? `<img class="vignette" src="${esc(urlImage(p.image))}" alt="" loading="lazy" />` : ""}
              <div>
                <h3>${esc(p.titre)}</h3>
                <p>${esc(p.description)}</p>
                <span class="etat ${visible ? "ok" : "attente"}"><i class="fa-solid ${visible ? "fa-eye" : "fa-pause"}"></i>${visible ? "Visible" : "Suspendu"}</span>
                <span class="etat ${p.avancement && p.type ? "" : "attente"}">${p.avancement && p.type ? `${nomsAvancement[p.avancement]}, ${nomsType[p.type].toLowerCase()}` : "À compléter : état et type"}</span>
              </div>
              <div class="cote">
                <div class="ordre">
                  <span>Position ${i + 1}</span>
                  ${i ? bouton("premier", p.id, "Mettre en premier") : ""}
                  ${fleche("monter", p, "up", "Monter", i === 0)}
                  ${fleche("descendre", p, "down", "Descendre", i === projets.length - 1)}
                </div>
                <div class="boutons">
                  ${bouton("modifier", p.id, "Modifier")}
                  ${bouton("basculer", p.id, visible ? "Suspendre" : "Remettre en ligne")}
                  ${bouton("supprimer", p.id, "Supprimer", "rouge")}
                </div>
              </div>
            </article>`;
          })
          .join("")
      : vide("Aucun projet. Ajoutez le premier.");
  }

  // ─── Traduction des projets ───
  // MyMemory : service gratuit, sans clé, 5 000 caractères par jour.
  const LANGUES = ["en", "es"];
  const A_TRADUIRE = ["description", "categorie"];

  async function traduireTexte(texte, langue) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(texte)}&langpair=fr|${langue}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      referrerPolicy: "no-referrer",
    });
    const data = await res.json();
    const brut = data.responseData?.translatedText;
    if (Number(data.responseStatus) !== 200 || data.quotaFinished || !brut) {
      throw new Error(`Traduction impossible : ${data.responseStatus}`);
    }
    // Le service renvoie parfois des caractères codés (&#39; pour l'apostrophe)
    const lu = new DOMParser().parseFromString(brut, "text/html");
    return lu.documentElement.textContent.trim().slice(0, 200);
  }

  // Garde les textes relus, traduit les autres. Un échec ne bloque jamais
  // l'enregistrement : le site affiche alors le texte français.
  async function traduireProjet(ligne, ancien, champs) {
    const traductions = { en: {}, es: {} };
    let echec = false;
    let nouveau = false;
    await Promise.all(
      LANGUES.flatMap((langue) =>
        A_TRADUIRE.map(async (champ) => {
          const source = ligne[champ];
          if (!source) return;
          const saisi = champs[`${langue}_${champ}`].value.trim();
          const avant = ancien?.traductions?.[langue]?.[champ] ?? "";
          if (saisi && (saisi !== avant || source === ancien?.[champ])) {
            traductions[langue][champ] = saisi;
            return;
          }
          try {
            traductions[langue][champ] = await traduireTexte(source, langue);
            nouveau = true;
          } catch (err) {
            console.error(err);
            echec = true;
          }
        }),
      ),
    );
    return { traductions, echec, nouveau };
  }

  function ouvrirProjet(p) {
    enEdition = p;
    const f = $("form-projet");
    f.reset();
    f.querySelector(".erreur").textContent = "";
    $("titre-projet").textContent = p ? "Modifier le projet" : "Ajouter un projet";
    for (const champ of ["titre", "description", "categorie", "lien"]) {
      f.elements[champ].value = p?.[champ] ?? "";
    }
    for (const langue of LANGUES) {
      for (const champ of A_TRADUIRE) {
        f.elements[`${langue}_${champ}`].value = p?.traductions?.[langue]?.[champ] ?? "";
      }
    }
    f.querySelector("details").open = false;
    f.elements.avancement.value = p?.avancement ?? "";
    f.elements.type.value = p?.type ?? "";
    compterDescription();
    f.elements.publie.checked = p ? p.statut === "publie" : true;
    $("apercu").hidden = !p?.image;
    if (p?.image) $("apercu").src = urlImage(p.image);
    $("dialogue-projet").showModal();
  }

  $("ajouter-projet").addEventListener("click", () => ouvrirProjet(null));

  $("form-projet").elements.fichier.addEventListener("change", (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    $("apercu").src = URL.createObjectURL(fichier);
    $("apercu").hidden = false;
  });

  // Réduit l'image à 1200 px de large, en WebP (ou JPEG si le navigateur ne sait pas)
  async function alleger(fichier) {
    let source;
    try {
      source = await createImageBitmap(fichier);
    } catch {
      throw new Error("Cette image est illisible. Choisissez un PNG, JPEG ou WebP.");
    }
    const echelle = Math.min(1, 1200 / source.width);
    const toile = document.createElement("canvas");
    toile.width = Math.round(source.width * echelle);
    toile.height = Math.round(source.height * echelle);
    const ctx = toile.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, toile.width, toile.height);
    ctx.drawImage(source, 0, 0, toile.width, toile.height);
    const versBlob = (type) =>
      new Promise((ok) => toile.toBlob(ok, type, 0.8));
    let blob = await versBlob("image/webp");
    if (blob?.type !== "image/webp") blob = await versBlob("image/jpeg");
    if (!blob || blob.size > 2097152) {
      throw new Error("Cette image est trop grande. Choisissez-en une plus petite.");
    }
    return blob;
  }

  // Une image orpheline ne gêne pas le site : on signale sans bloquer
  async function effacerImage(chemin) {
    if (!chemin) return;
    const { error } = await images.remove([chemin]);
    if (error) console.error(error);
  }

  surEnvoi($("form-projet"), async (champs) => {
    const ancien = enEdition;
    const ligne = {
      titre: champs.titre.value.trim(),
      description: champs.description.value.trim(),
      categorie: champs.categorie.value.trim() || null,
      lien: champs.lien.value.trim() || null,
      avancement: champs.avancement.value,
      type: champs.type.value,
      statut: champs.publie.checked ? "publie" : "suspendu",
    };
    if (!ligne.titre || !ligne.description) {
      throw new Error("Le nom et la description sont obligatoires.");
    }
    if (ligne.description.length > LIMITE_DESCRIPTION) {
      throw new Error(`La description dépasse ${LIMITE_DESCRIPTION} caractères.`);
    }

    const { traductions, echec, nouveau } = await traduireProjet(ligne, ancien, champs);
    ligne.traductions = traductions;

    const fichier = champs.fichier.files[0];
    if (fichier) {
      const blob = await alleger(fichier);
      const chemin = `${crypto.randomUUID()}.${blob.type === "image/webp" ? "webp" : "jpg"}`;
      await executer(
        images.upload(chemin, blob, {
          contentType: blob.type,
          cacheControl: "31536000",
        }),
      );
      ligne.image = chemin;
    }

    try {
      await executer(
        ancien
          ? db.from("projets").update(ligne).eq("id", ancien.id).select().single()
          : db.from("projets").insert(ligne).select().single(),
      );
    } catch (err) {
      await effacerImage(ligne.image);
      throw err;
    }
    if (ligne.image) await effacerImage(ancien?.image);

    $("dialogue-projet").close();
    const fait = ancien ? "Projet modifié." : "Projet ajouté.";
    if (echec) {
      message(`${fait} Traduction incomplète : le texte français s'affichera. Réessayez plus tard avec Modifier, puis Enregistrer.`, true);
    } else {
      message(nouveau ? `${fait} Traductions ajoutées : relisez-les dans Modifier.` : fait);
    }
    await chargerProjets();
  });

  // Place un projet à un autre rang (0 = premier), puis enregistre tout l'ordre
  async function deplacer(id, versRang) {
    const ids = projets.map((p) => p.id);
    const rang = ids.indexOf(id);
    ids.splice(versRang(rang), 0, ids.splice(rang, 1)[0]);
    await executer(db.rpc("ordonner_projets", { p_ids: ids }));
    await chargerProjets();
    message(`« ${projets.find((p) => p.id === id).titre} » est en position ${ids.indexOf(id) + 1}.`);
  }

  surActions($("liste-projets"), {
    premier: (id) => deplacer(id, () => 0),
    monter: (id) => deplacer(id, (rang) => rang - 1),
    descendre: (id) => deplacer(id, (rang) => rang + 1),
    modifier: (id) => ouvrirProjet(projets.find((p) => p.id === id)),
    basculer: async (id) => {
      const visible = projets.find((p) => p.id === id).statut === "publie";
      await executer(
        db
          .from("projets")
          .update({ statut: visible ? "suspendu" : "publie" })
          .eq("id", id)
          .select()
          .single(),
      );
      message(visible ? "Projet suspendu." : "Projet remis en ligne.");
      await chargerProjets();
    },
    supprimer: async (id) => {
      const p = projets.find((x) => x.id === id);
      if (!(await confirmer(`Supprimer « ${p.titre} » ?`))) return;
      await executer(db.from("projets").delete().eq("id", id).select().single());
      await effacerImage(p.image);
      message("Projet supprimé.");
      await chargerProjets();
    },
  });

  // ─── Expériences ─────────────────────────────────────────
  const moisAnnee = (iso) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });

  const optionsMois = [...Array(12)]
    .map((_, i) => {
      const nom = new Date(Date.UTC(2024, i, 1)).toLocaleDateString("fr-FR", {
        month: "long",
        timeZone: "UTC",
      });
      return `<option value="${String(i + 1).padStart(2, "0")}">${nom}</option>`;
    })
    .join("");
  for (const nom of ["debut_mois", "fin_mois"]) {
    $("form-experience").elements[nom].innerHTML =
      `<option value="">Mois</option>${optionsMois}`;
  }

  let cvSuspendu = false;

  async function chargerFichierCv() {
    const [fichiers, suspendu] = await Promise.all([
      executer(fichiersCv.list()),
      executer(db.rpc("cv_suspendu")),
    ]);
    cvSuspendu = suspendu;
    const cv = fichiers.find((f) => f.name === NOM_CV);
    $("voir-cv").hidden = $("basculer-cv").hidden = !cv;
    if (!cv) {
      $("etat-cv").textContent =
        "Aucun CV envoyé. Les visiteurs voient un message à la place.";
      return;
    }
    const date = new Date(cv.updated_at).toLocaleString("fr-FR", {
      dateStyle: "long",
      timeStyle: "short",
    });
    $("etat-cv").textContent = `Envoyé le ${date}. ${
      suspendu
        ? "Téléchargement suspendu : les visiteurs voient un message à la place."
        : "Les visiteurs peuvent télécharger ce fichier."
    }`;
    $("basculer-cv").textContent = suspendu
      ? "Rendre téléchargeable"
      : "Suspendre le téléchargement";
    // Lien temporaire réservé à l'administrateur : il marche aussi quand le CV est suspendu
    $("voir-cv").href = (
      await executer(fichiersCv.createSignedUrl(NOM_CV, 3600))
    ).signedUrl;
  }

  $("basculer-cv").addEventListener("click", async () => {
    const b = $("basculer-cv");
    b.disabled = true;
    try {
      const suspendu = await executer(
        db.rpc("cv_suspendu", { p_suspendre: !cvSuspendu }),
      );
      message(
        suspendu ? "Téléchargement du CV suspendu." : "CV de nouveau téléchargeable.",
      );
      await chargerFichierCv();
    } catch (err) {
      message(err.message, true);
    } finally {
      b.disabled = false;
    }
  });

  $("envoyer-cv").addEventListener("click", () => $("choix-cv").click());
  $("choix-cv").addEventListener("change", async (e) => {
    const fichier = e.target.files[0];
    e.target.value = ""; // permet de renvoyer le même fichier
    if (!fichier) return;
    const b = $("envoyer-cv");
    b.disabled = true;
    b.textContent = "Envoi en cours…";
    try {
      if ((await fichier.slice(0, 5).text()) !== "%PDF-") {
        throw new Error("Ce fichier n'est pas un PDF.");
      }
      if (fichier.size > 5242880) {
        throw new Error("Ce PDF dépasse 5 Mo. Réduisez-le, puis réessayez.");
      }
      await executer(
        fichiersCv.upload(NOM_CV, fichier, {
          contentType: "application/pdf",
          cacheControl: "0",
          upsert: true,
        }),
      );
      message(
        cvSuspendu
          ? "Nouveau CV enregistré. Le téléchargement reste suspendu."
          : "Nouveau CV en ligne. Il remplace l'ancien.",
      );
      await chargerFichierCv();
    } catch (err) {
      message(err.message, true);
    } finally {
      b.disabled = false;
      b.textContent = "Envoyer un nouveau CV";
    }
  });

  async function chargerCv() {
    await Promise.all([chargerFichierCv(), chargerExperiences()]);
  }

  async function chargerExperiences() {
    experiences = await executer(
      db.from("experiences").select("*").order("debut", { ascending: false }),
    );
    $("liste-experiences").innerHTML = experiences.length
      ? experiences
          .map(
            (x) => `<article class="ligne">
              <div>
                <h3>${esc(x.poste)}</h3>
                <p>${esc(x.entreprise)}</p>
                <p>${esc(moisAnnee(x.debut))} à ${x.fin ? esc(moisAnnee(x.fin)) : "aujourd'hui"}</p>
                ${x.description ? `<p class="texte-long">${esc(x.description)}</p>` : ""}
              </div>
              <div class="boutons">
                ${bouton("modifier", x.id, "Modifier")}
                ${bouton("supprimer", x.id, "Supprimer", "rouge")}
              </div>
            </article>`,
          )
          .join("")
      : vide("Aucune expérience. La section reste masquée sur le CV.");
  }

  function reglerFin() {
    const f = $("form-experience").elements;
    $("champs-fin").hidden = $("champs-fin").disabled = f.en_cours.checked;
  }
  $("form-experience").elements.en_cours.addEventListener("change", reglerFin);

  function ouvrirExperience(x) {
    enEdition = x;
    const f = $("form-experience");
    f.reset();
    f.querySelector(".erreur").textContent = "";
    $("titre-experience").textContent = x
      ? "Modifier l'expérience"
      : "Ajouter une expérience";
    if (x) {
      for (const champ of ["poste", "entreprise", "description"]) {
        f.elements[champ].value = x[champ] ?? "";
      }
      for (const borne of ["debut", "fin"]) {
        const [annee, mois] = (x[borne] ?? "").split("-");
        f.elements[`${borne}_annee`].value = annee || "";
        f.elements[`${borne}_mois`].value = mois || "";
      }
      f.elements.en_cours.checked = !x.fin;
    }
    reglerFin();
    $("dialogue-experience").showModal();
  }

  $("ajouter-experience").addEventListener("click", () => ouvrirExperience(null));

  surEnvoi($("form-experience"), async (champs) => {
    const ancien = enEdition;
    const ligne = {
      poste: champs.poste.value.trim(),
      entreprise: champs.entreprise.value.trim(),
      description: champs.description.value.trim() || null,
      debut: `${champs.debut_annee.value}-${champs.debut_mois.value}-01`,
      fin: champs.en_cours.checked
        ? null
        : `${champs.fin_annee.value}-${champs.fin_mois.value}-01`,
    };
    if (!ligne.poste || !ligne.entreprise) {
      throw new Error("Le poste et l'entreprise sont obligatoires.");
    }
    if (ligne.fin && ligne.fin < ligne.debut) {
      throw new Error("La date de fin est avant la date de début.");
    }
    await executer(
      ancien
        ? db.from("experiences").update(ligne).eq("id", ancien.id).select().single()
        : db.from("experiences").insert(ligne).select().single(),
    );
    $("dialogue-experience").close();
    message(ancien ? "Expérience modifiée." : "Expérience ajoutée.");
    await chargerExperiences();
  });

  surActions($("liste-experiences"), {
    modifier: (id) => ouvrirExperience(experiences.find((x) => x.id === id)),
    supprimer: async (id) => {
      const x = experiences.find((e) => e.id === id);
      if (!(await confirmer(`Supprimer « ${x.poste} » ?`))) return;
      await executer(db.from("experiences").delete().eq("id", id).select().single());
      message("Expérience supprimée.");
      await chargerExperiences();
    },
  });

  // ─── Visites ─────────────────────────────────────────────
  const nomsPays = new Intl.DisplayNames("fr", { type: "region" });
  const nomPays = (code) => {
    if (code === "XX") return "Pays inconnu";
    try {
      return nomsPays.of(code);
    } catch {
      return code;
    }
  };
  const nomPage = (p) => (p === "/" ? "Accueil" : p.replace(/^\/pages\//, ""));
  const nombre = (n) => Number(n).toLocaleString("fr-FR");
  const jourCourt = (iso) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });

  function tableau(titre, lignes, nommer) {
    return `<div class="bloc"><h2>${titre}</h2>${
      lignes.length
        ? `<table><tbody>${lignes.map((l) => `<tr><td>${esc(nommer(l.nom))}</td><td>${nombre(l.n)}</td></tr>`).join("")}</tbody></table>`
        : `<p class="discret">Rien pour le moment.</p>`
    }</div>`;
  }

  async function chargerVisites() {
    const [s, journal] = await Promise.all([
      executer(
        db.rpc("stats_visites", {
          p_jours: Number($("periode").value),
          p_fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        }),
      ),
      executer(
        db.from("visites").select("*").order("id", { ascending: false }).limit(50),
      ),
    ]);
    const max = Math.max(1, ...s.jours.map((j) => j.vues));
    const chiffre = (n, texte) =>
      `<div class="bloc chiffre"><b>${nombre(n)}</b><span>${texte}</span></div>`;

    $("stats").innerHTML = `
      <div class="chiffres">
        ${chiffre(s.visites, "Visites")}
        ${chiffre(s.vues, "Pages vues")}
        ${chiffre(s.clics, "Clics")}
        ${chiffre(s.pays_total, "Pays")}
      </div>
      <div class="bloc">
        <h2>Pages vues par jour <small>(maximum : ${nombre(max === 1 && !s.vues ? 0 : max)})</small></h2>
        <div class="graphe" id="graphe" role="img" aria-label="Pages vues par jour, ${nombre(s.vues)} au total">
          ${s.jours.map((j) => `<div data-texte="${esc(`${jourCourt(j.jour)} : ${nombre(j.vues)}`)}" style="--h:${(j.vues / max) * 100}%;--min:${j.vues ? "3px" : "0"}"></div>`).join("")}
        </div>
        <div class="axe"><span>${jourCourt(s.jours[0].jour)}</span><span>${jourCourt(s.jours.at(-1).jour)}</span></div>
      </div>
      <div class="tableaux">
        ${tableau("Pays (pages vues)", s.pays, nomPays)}
        ${tableau("Pages visitées", s.pages, nomPage)}
        ${tableau("Clics", s.liens, (n) => n)}
        ${tableau("Provenance des visites", s.sources, (n) => n || "Accès direct")}
      </div>
      <div class="bloc" style="margin-top:12px">
        <h2>50 dernières actions</h2>
        ${
          journal.length
            ? `<div class="defile"><table class="journal"><thead><tr><th>Date</th><th>Pays</th><th>Page</th><th>Action</th><th>Appareil</th></tr></thead><tbody>${journal
                .map(
                  (v) => `<tr>
                    <td>${new Date(v.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td>${esc(nomPays(v.pays))}</td>
                    <td>${esc(nomPage(v.page))}</td>
                    <td>${v.type === "vue" ? "Page vue" : `Clic : ${esc(v.element ?? v.cible)}`}</td>
                    <td>${esc(v.appareil ?? "")}</td>
                  </tr>`,
                )
                .join("")}</tbody></table></div>`
            : `<p class="discret">Rien pour le moment.</p>`
        }
      </div>`;

    const graphe = $("graphe");
    const bulle = document.createElement("span");
    bulle.className = "bulle";
    bulle.hidden = true;
    graphe.append(bulle);
    graphe.addEventListener("pointermove", (e) => {
      const barre = e.target.closest("[data-texte]");
      if (!barre) return;
      bulle.textContent = barre.dataset.texte;
      bulle.hidden = false;
      const demi = bulle.offsetWidth / 2;
      const centre = barre.offsetLeft + barre.offsetWidth / 2;
      bulle.style.left = `${Math.min(Math.max(centre, demi), graphe.offsetWidth - demi)}px`;
    });
    graphe.addEventListener("pointerleave", () => (bulle.hidden = true));
  }
  $("periode").addEventListener("change", afficherSection);

  // ─── Témoignages ─────────────────────────────────────────
  const etats = {
    pending: ["attente", "fa-clock", "En attente"],
    approved: ["ok", "fa-check", "Approuvé"],
    rejected: ["", "fa-xmark", "Rejeté"],
  };

  async function chargerTemoignages() {
    temoignages = await executer(
      db.from("temoignages").select("*").order("created_at", { ascending: false }),
    );
    afficherTemoignages();
  }

  function afficherTemoignages() {
    const filtre = $("filtre-temoignages");
    const libelles = { pending: "En attente", approved: "Approuvés", rejected: "Rejetés", all: "Tous" };
    for (const o of filtre.options) {
      const n = temoignages.filter((t) => o.value === "all" || t.statut === o.value).length;
      o.textContent = `${libelles[o.value]} (${n})`;
    }
    const lignes = temoignages.filter(
      (t) => filtre.value === "all" || t.statut === filtre.value,
    );
    $("liste-temoignages").innerHTML = lignes.length
      ? lignes
          .map((t) => {
            const [classe, icone, libelle] = etats[t.statut] ?? ["", "", t.statut];
            const details = [t.role, t.email, t.type_projet].filter(Boolean).join(", ");
            return `<article class="ligne">
              <div>
                <h3>${esc(t.nom)}, ${Number(t.note)}/5</h3>
                <p>${esc(details)}</p>
                <p class="texte-long">${esc(t.message)}</p>
                <span class="etat ${classe}"><i class="fa-solid ${icone}"></i>${esc(libelle)}, ${new Date(t.created_at).toLocaleDateString("fr-FR")}</span>
              </div>
              <div class="boutons">
                ${t.statut !== "approved" ? bouton("approuver", t.id, "Approuver") : ""}
                ${t.statut !== "rejected" ? bouton("rejeter", t.id, "Rejeter") : ""}
                ${t.statut !== "pending" ? bouton("supprimer", t.id, "Supprimer", "rouge") : ""}
              </div>
            </article>`;
          })
          .join("")
      : vide("Aucun témoignage ici.");
  }
  $("filtre-temoignages").addEventListener("change", afficherTemoignages);

  async function changerStatut(id, statut, texte) {
    await executer(
      db.from("temoignages").update({ statut }).eq("id", id).select().single(),
    );
    message(texte);
    await chargerTemoignages();
  }
  surActions($("liste-temoignages"), {
    approuver: (id) => changerStatut(id, "approved", "Témoignage approuvé."),
    rejeter: (id) => changerStatut(id, "rejected", "Témoignage rejeté."),
    supprimer: async (id) => {
      const t = temoignages.find((x) => String(x.id) === id);
      if (!(await confirmer(`Supprimer le témoignage de ${t.nom} ?`))) return;
      await executer(db.from("temoignages").delete().eq("id", id).select().single());
      message("Témoignage supprimé.");
      await chargerTemoignages();
    },
  });

  // ─── Démarrage ───────────────────────────────────────────
  const { data } = await db.auth.getSession();
  if (data.session) {
    try {
      await ouvrir();
      return;
    } catch (err) {
      $("erreur-connexion").textContent = err.message;
    }
  }
  $("connexion").hidden = false;
})();
