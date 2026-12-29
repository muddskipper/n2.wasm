# A worm brain in a browser tab: what the wiring does, and what it doesn't

**The abstract's abstract.** I gave a worm's 302 neurons a body. It crawls like a real worm. The neurons deserve less of the credit than you would hope.

> The nematode *C. elegans* was the first animal to have its whole nervous system mapped, neuron by neuron, and that map has since been redrawn in much more detail [1]. This note asks what happens if we take it literally: 302 neurons, connected as published, driving a simulated body on a simulated agar plate, fast enough to run live in a web page. The result crawls at 0.12 body lengths per second with a head-to-tail wave of about 0.6 body lengths, close to a real worm on agar (0.14 and 0.65 [22, 24]), and the smoothness of its crawl falls within or just past the range of real recordings. However, the map alone does not produce this. About 40 per cent of the simulated neurons are stuck fully on and carry no signal, the direction of the crawl depends on a scripted swing of the head, and the worm finds food and warmth only because a formula bends its neck. It also never backs up when it should. We go through each part of the model, separate what comes from the wiring from what I imposed, and finish with the fourteen published experiments I tested it against, of which it passes six for reasons that are not flattering.

<figure class="pair">
<img src="../web/figures/look-a.png" alt="Worm A: five outlines of a crawling worm, three seconds apart, travelling left to right in an S shape">
<img src="../web/figures/look-b.png" alt="Worm B: five outlines of a crawling worm, three seconds apart, travelling left to right in an S shape">
<figcaption><b>Figure 1. One of these is real.</b> Two worms crawling left to right, drawn every 3 seconds, pale to dark. One was filmed under a microscope. The other is arithmetic. The body thickness is drawn in the same way for both.<details><summary>Which one is the real worm?</summary>Worm A. It is a wild-type worm from the Open Worm Movement Database (Schafer lab, CC BY 4.0, recording 1022696), and I kept it out of the tuning. Worm B is the one on this site. If you got it wrong, thank you.</details></figcaption>
</figure>

## 1. The problem with a map

A connectome tells us who talks to whom. It does not tell us what they say. The map from Cook et al. [1] gives every connection and roughly how big it is, but it leaves out whether each connection excites or inhibits, how strong it really is, and what each neuron does with what it hears. It is a bit like having the wiring diagram for a car with no labels, no voltages, and no engine.

So to get a worm out of a wiring diagram we need three more things: a model of a neuron, a body for the neurons to move, and senses that report back what the body did. Others have built these pieces before me [2, 7, 8, 16], and most of the ideas here are theirs. My version puts them in one loop that runs in a browser tab.

<figure class="loop">
<svg viewBox="0 0 360 372" role="img" aria-label="Loop diagram. Neurons drive muscles, muscles bend the body, the body moves across the plate, and the senses report smell, warmth and bending back to the neurons. Scripted additions enter at the neurons and at the muscles.">
<defs><marker id="ah" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#333"/></marker></defs>
<g fill="#f3efe6" stroke="#333"><rect x="85" y="6" width="190" height="66" rx="3"/><rect x="190" y="118" width="164" height="66" rx="3"/><rect x="190" y="222" width="164" height="50" rx="3"/><rect x="100" y="316" width="160" height="50" rx="3"/><rect x="6" y="156" width="138" height="82" rx="3"/></g>
<g font-family="Georgia,serif" text-anchor="middle" fill="#1b1b1f"><g font-size="16"><text x="180" y="27">302 neurons</text><text x="272" y="139">Muscles</text><text x="272" y="243">Body</text><text x="180" y="337">Plate</text><text x="75" y="180">Senses</text></g>
<g font-size="12.5"><text x="180" y="45">wired as published</text><text x="272" y="156">24 pairs, back and belly</text><text x="272" y="261">24 links, dragged through agar</text><text x="180" y="355">food and warmth</text><text x="75" y="200">smell, warmth, and</text><text x="75" y="216">its own bending</text></g>
<g font-size="12.5" fill="#a03f06" font-style="italic"><text x="180" y="63">+ scripted moods</text><text x="272" y="174">+ scripted head and steering</text></g></g>
<g stroke="#333" stroke-width="1.5" fill="none" marker-end="url(#ah)"><path d="M240,72 L262,116"/><path d="M272,184 V220"/><path d="M262,272 L226,314"/><path d="M118,316 L78,240"/><path d="M76,156 L112,74"/><path d="M190,240 C172,238 162,226 147,214" stroke-dasharray="5 4"/></g>
</svg>
<figcaption><b>Figure 2. The loop.</b> Neurons pull muscles, muscles bend the body, the body moves, and the worm senses the result. The dashed line is the worm feeling its own shape. Everything in rust is a formula I wrote, and it enters the loop in the same places a real signal would. Section 7 is about those.</figcaption>
</figure>

## 2. The wiring

The connections come from the whole-animal map of the adult hermaphrodite [1], through the edge list in OpenWorm's ConnectomeToolbox.

| What | How many |
|---|---|
| Neurons | 302 |
| Chemical connections (one-way) | 3,638 |
| Gap junctions (two-way) | 1,080 |
| Contacts onto muscle | 690 |
| Muscle groups | 48, or 24 along the back and 24 along the belly |

A connection's weight is its synapse count divided by 10. Gap junctions are averaged over both directions, since electricity should not care which end we counted from.

<figure class="pair">
<img src="../web/figures/wiring.png" alt="Matrix of connections between 302 neurons, sending neuron down and receiving neuron across; sparse, with diagonal stripes in the lower right corner">
<img src="../web/figures/stuck.png" alt="Histogram of average activation; 142 of 302 neurons average above 0.9">
<figcaption><b>Figure 3. The map, and what it does when switched on.</b> Left: every connection between neurons, listed alphabetically. The short diagonal stripes are mostly motor neurons, each talking to its neighbours down the body. Right: how active each neuron is on average over a minute of crawling. Nearly half of them end up in the last bar, which is a problem (Section 3).</figcaption>
</figure>

**The signs are assumed.** The map does not say which connections excite and which inhibit. I made every neuron excitatory except a documented set that releases GABA (DD, VD, RME, AVL, DVB and RIS [10]). That is 26 inhibitory neurons by evidence and 276 excitatory ones by assumption, and the assumption is certainly wrong for some of them, because real worm synapses also use glutamate receptors of both signs and a whole second system of neuropeptides.

I also overrode the map in two places. The neurons that command forward motion and the ones that command backward motion inhibit each other here, so that the worm mostly does one at a time. The real relationship is more complicated than that [27]. And the contacts from the front touch cells to AVD are 26 times stronger than wired, left over from an attempt to make touch work. It did not work (Section 9).

## 3. A neuron

Most worm neurons do not fire all-or-none spikes. Their voltage slides up and down, and they pass on more or less signal accordingly [9]. This is convenient, because it means a neuron can be modelled as one leaky container of charge. The voltage $V_i$ of neuron $i$ changes with everything flowing in and out:

$$
\begin{gathered}
C\,\dfrac{dV_i}{dt} = \underbrace{-\,g_L\,(V_i-E_L)}_{\text{leak}}\\[5pt]
\underbrace{-\;\alpha_g \textstyle\sum_{j} G_{ij}\,(V_i-V_j)}_{\text{gap junctions}}\\[5pt]
\underbrace{-\;\alpha_c \textstyle\sum_{j} W_{ij}\, s_j\,(V_i-E_j)}_{\text{synapses}}\;+\;I_i\;+\;\eta_i
\end{gathered}
\tag{1}
$$

$G$ and $W$ are the map. $E_j$ is the voltage that a synapse pulls toward, 0 mV if neuron $j$ excites and $-80$ mV if it inhibits. $I_i$ is input from the senses, and $\eta_i$ is noise. The remaining term, $s_j$, is how open the synapse is. It follows the sender's voltage through an S-shaped curve:

$$
\begin{gathered}
a_j=\sigma\!\left(\dfrac{V_j+40\ \mathrm{mV}}{6\ \mathrm{mV}}\right),\quad \sigma(x)=\dfrac{1}{1+e^{-x}}\\[5pt]
\tau_s\,\dfrac{ds_j}{dt}=a_j-s_j
\end{gathered}
\tag{2}
$$

We call $a_j$ the neuron's activation: 0 is silent and 1 is fully on.

**Nearly half the brain is shouting.** Here is the first real failure. With mostly excitatory wiring and the same S-curve for every neuron, excitation piles up. 126 of the 302 neurons stay above 90 per cent activation the whole time, and only 75 swing by more than 20 per cent. A neuron that is always on is like a horn that is always honking. It is loud, but it tells you nothing.

<figure class="one">
<img src="../web/figures/raster.png" alt="Activation of 302 neurons over 30 seconds, sorted by average; the top half is solid dark, a band near the bottom flickers in rhythm">
<figcaption><b>Figure 4. Thirty seconds inside the worm.</b> One row per neuron, busiest at the top. The solid upper half is the part that is stuck on. The flickering band below it is the motor system stepping through the crawl.</figcaption>
</figure>

I tried giving each neuron its own curve, centred on where that neuron tends to sit. That does fix the shouting, but every version of it I found crawled worse. The better fix is probably to fit the balance of excitation and inhibition to recordings of real brains [19], and I have not done that.

**Taking a step in time.** If we hold everything else still for a moment, Eq. 1 has an exact solution, a plain exponential slide from where the voltage is toward where it is headed, $V_i^{\infty}$:

$$
\begin{gathered}
V_i(t+\Delta t)=V_i^{\infty}\qquad\qquad\\[5pt]
\quad+\,\big(V_i(t)-V_i^{\infty}\big)\,e^{-g_i\Delta t/C}
\end{gathered}
\tag{3}
$$

where $g_i$ is everything conducting at that moment. The new voltage always lands between the old one and the target, so the simulation cannot blow up, no matter how large the step. It can only get less accurate. The page uses steps of 0.25 ms, and compared with 0.1 ms the crawl changes by less than one per cent (Appendix D).

**Noise.** Four kinds of neuron (AVA, AVB, RIM and AWC) receive a small random current, 2 pA in size and with a memory of 100 ms [17]. It comes from a seeded generator, so the same seed always gives the same worm.

## 4. A rhythm

This wiring does not crawl if we just switch it on. Something has to keep time. In real worms, motor neurons along the body can oscillate by themselves [4, 26], so I gave that ability to the ones that drive forward and backward crawling (DA, DB, VA and VB). Each gets two extra currents:

$$
\begin{gathered}
-\,g_p\,a_i\,(V_i-0)\;-\;g_a\,m_i\,(V_i+80\ \mathrm{mV})\\[5pt]
\tau_a\,\dfrac{dm_i}{dt}=\max\!\left(0,\dfrac{a_i-a_{\mathrm{rest}}}{1-a_{\mathrm{rest}}}\right)-m_i
\end{gathered}
\tag{4}
$$

The first current pushes an active neuron to be more active. The second builds up slowly ($\tau_a = 1.8$ s) and drags it back down. Together they make a neuron that switches on, gets tired, switches off, recovers, and repeats.

To turn many separate rhythms into one travelling wave, the motor neurons also feel the body bend, as real ones do [3, 11]. A forward-type neuron at segment $k_i$ feels the curvature $\kappa$ half a segment ahead of itself, and a backward-type one half a segment behind:

$$
\begin{gathered}
I^{\mathrm{bend}}_i = 0.88\;\varsigma_i\;\kappa\big(k_i\mp 0.499\big)\\[5pt]
\varsigma_i=\pm1\ \text{for back or belly}
\end{gathered}
\tag{5}
$$

Both parts are necessary. Without the bend sense the wave falls apart into small irregular wiggles and the worm goes almost nowhere. Without the rhythm it locks into one bend and stays there.

## 5. A body

**Muscles.** Each of the 48 muscle groups adds up its motor neurons through the contacts $w_{np}$ in the map, positively or negatively ($\epsilon_n$) depending on the neuron, and responds slowly:

$$
\begin{gathered}
\tau_m\,\dfrac{dm_p}{dt}=\sum_{n}\epsilon_n\,w_{np}\,\big(a_n-a_{\mathrm{rest}}\big)-m_p\\[5pt]
\tau_m=355\ \mathrm{ms}
\end{gathered}
\tag{6}
$$

What bends the worm is the difference between back and belly, $d_k$. We smooth it along the body, since neighbouring muscles are electrically coupled, and subtract its own running average, giving $\tilde d_k$. Without that subtraction the worm holds a permanent lean, as if looking over its shoulder. The bend that segment $k$ is asking for is then

$$
\begin{gathered}
\kappa^{*}_k=\gamma_k\,b_k\,\tilde d_k\\[5pt]
\gamma_k=2.65\,\Big(1+0.83\,\tfrac{k}{23}\Big)\\[5pt]
b_k = 1+0.3\,e^{-k/3}
\end{gathered}
\tag{7}
$$

**Bending through agar.** The body is 24 stiff links with 23 joints. Asking for a bend is not the same as getting one, because the joint has to drag the rest of the worm sideways through the agar first. Each joint angle $\phi_j$ is a damped spring, pulled toward its target $\phi^{*}_j$ and held back by the drag torque $T_j$ of everything behind it:

$$
\begin{gathered}
B\,\big(\phi^{*}_j-\phi_j\big)=B\,\tau_b\,\dot\phi_j+T_j\\[5pt]
T_j=\sum_{k>j}\Big[(r_k-p_j)\times D_k v_k\\[5pt]
\qquad\qquad+\tfrac{1}{12}K_N L^3\,\omega_k\Big]
\end{gathered}
\tag{8}
$$

This one equation made the biggest visible difference to the worm. My first version had no $T_j$, and its body snapped from one bend to the next. With it, a sudden change in the muscles becomes a smooth change in the body. We will see it in Section 8.

**Why bending moves it forward.** At this size there is no coasting. A worm that stops pushing stops moving, so all the forces must cancel at every instant. The useful trick is that a thin body slides along its length much more easily than sideways [5, 6]. I use a ratio of 40, which makes each part of the worm tend to follow the track laid down by the part ahead of it. With $D_k$ as the drag on link $k$, moving at velocity $v_k$ and turning at $\omega_k$, the whole-body motion follows from

$$
\begin{gathered}
\sum_k D_k v_k=0\\[5pt]
\sum_k\Big[(r_k-r_0)\times D_k v_k\\[5pt]
\qquad\qquad+\tfrac{1}{12}K_N L^3\,\omega_k\Big]=0
\end{gathered}
\tag{9}
$$

The consequence is that the worm always moves opposite to its wave. If the wave runs from head to tail, the worm goes forward. If it runs from tail to head, the worm goes backward. Remember this for Section 7.

## 6. Senses

**Smell.** Food gives off a smell that fades with distance, falling to about a third for every 3 body lengths. The worm compares a fast average of the smell (half a second) with a slow one (ten seconds):

$$
\begin{gathered}
S=\dfrac{c_{\mathrm{fast}}-c_{\mathrm{slow}}}{c_{\mathrm{fast}}+c_{\mathrm{slow}}+0.02}\\[5pt]
I=\pm\,30\ \mathrm{pA}\times S
\end{gathered}
\tag{10}
$$

So it responds to change rather than to amount. Neurons that like an increase (ASEL and both AWA cells) get the plus sign, and neurons that like a decrease (ASER and both AWC cells) get the minus sign [12].

**Warmth.** *C. elegans* remembers the temperature it was raised at, $T_c$, and tries to get back to it [13, 20]. A cell called AFD does the sensing. In the model, whether warmer is better depends on which side of $T_c$ the worm is on:

$$
\sigma_T=-\tanh\!\Big(\frac{T-T_c}{1.5\ {}^\circ\mathrm{C}}\Big).
\tag{11}
$$

The temperature field is in the simulation, but the page has no control for it, so you will have to take Figure 9 on trust or run the code.

**Touch.** The code can poke the touch cells, but the signal dies before it reaches anything that matters. I also had to assume which way the touch cells push the command neurons, as earlier modellers of this circuit did [28]. There is no touch button on the page because it would do nothing.

## 7. My thumb on the scale

This is the section I would read first if somebody else had written this. Several of the things that make the worm look alive are formulas, not neurons.

### 7.1 The head

The motor neurons of the head are among those stuck on, so by themselves they barely move it. Instead, the first nine segments follow a script. We take the wave at segment 9, call it $x$, and extend it forward along the head with a set rhythm and wavelength:

$$
\begin{gathered}
\tilde d_k \mathrel{+}= 0.88\Big[x\cos\theta_k+\dfrac{\dot x}{\omega}\sin\theta_k\Big]\\[5pt]
\theta_k=\dfrac{2\pi\,(9-k)}{24\times0.53},\quad \omega=2\pi\times0.3\ \mathrm{s}^{-1}
\end{gathered}
\tag{12}
$$

This looks cosmetic. It is not. With the script switched off, **the wave turns around and the worm crawls backward**, in 8 out of 8 random starts.

<figure class="pair">
<img src="../web/figures/headon.png" alt="Head script on: bend along the body over 15 seconds, stripes running from head to tail">
<img src="../web/figures/headoff.png" alt="Head script off: stripes run from tail to head">
<figcaption><b>Figure 5. The head is steering the ship.</b> The bend of the body from head to tail (across) as time passes (down). Each coloured stripe is one bend travelling along the worm. With the script on, stripes lean toward the tail, and this worm covered 2.9 body lengths forward in 20 seconds. With it off, the same worm from the same start sends its waves the other way and covered 3.2 body lengths backward.</figcaption>
</figure>

So in this model the neurons and the body make the wave, but the script chooses which way it goes. My first version, with its simpler body, does go forward without the script, at about 0.13 body lengths per second. Therefore something in the smoother body or its new settings flips the balance, and what that is remains open. In real worms, signals passed down the body from the forward command neurons through gap junctions help the wave along [25]. A weak version of that is one suspect, but this is a guess and has not been tested.

### 7.2 Steering

The food signal does reach the right neurons, but I could not show that they steer the worm any better than chance. What steers it is a formula. Compare the smell on the left and right sides of the nose, and bend the neck toward the stronger side:

$$
\begin{gathered}
\kappa^{*}_k \mathrel{+}= u\,e^{-k/2.5}\\[5pt]
u_{\mathrm{food}}=-60\;\dfrac{(c_L-c_R)/2\delta}{\tfrac12(c_L+c_R)+0.02}\\[5pt]
u_{\mathrm{heat}}=-20\;\sigma_T\;\dfrac{T_L-T_R}{2\delta}
\end{gathered}
\tag{13}
$$

where $\delta=0.02$ body lengths to either side of the nose. The behaviour script of Section 7.3 then smooths this, scales it by how attentive the worm is at that moment, and limits it so that the neck cannot fold. Steering by slowly curving toward the better side is something real worms do [14]. Here, it is just not the neurons doing it.

<figure class="pair">
<img src="../web/figures/foodon.png" alt="Steering on: all 12 paths lead to the food">
<img src="../web/figures/foodoff.png" alt="Steering off: 3 of 12 paths reach the food, the others wander away">
<figcaption><b>Figure 6. Finding food, with and without the formula.</b> Twelve random starts (black dots), each 2.5 body lengths from the food (yellow), with two minutes to find it. Paths that made it are rust, and paths that did not are grey. The same twelve starts are used in both panels.</figcaption>
</figure>

### 7.3 Moods

Left alone, the crawl is as regular as a metronome, and it does not look alive. So a small script on top switches the worm between four states: running, lingering, stopping to look around, and turning. How long each lasts is random. Real worms also alternate between long-lasting roaming and dwelling [15], search nearby after losing food [12], curve by irregular amounts [29], and cast their heads quickly on top of the slow bend [30]. (I took these from the papers' abstracts.) Real states can last for minutes. Mine last for seconds, so that somebody visiting the page will see more than one.

The script does listen to the neurons a little. It reads the voltages of ASEL, ASER and AFD, so a change in smell makes the worm stop to look around, and things getting worse cuts a run short. It sets the pace by pushing current into AVB, the main forward command neuron, and the rhythm then follows AVB's voltage. But the states, their timing, the head sweeps and the turns are mine, and the numbers were set by eye.

### 7.4 The rest of the list

| What I imposed | Without it |
|---|---|
| Head swing (Eq. 12) | crawls backward, 8 of 8 starts |
| Food steering (Eq. 13) | finds food in 3 of 12 starts instead of 12 |
| Temperature steering (Eq. 13) | misses by 3.0 to 4.8 °C instead of about 0.4 °C |
| Built-in rhythm (Eq. 4) | locks into one bend |
| Subtracting the average bend | leans to one side |
| A steady 0.529 pA push into AVB | nothing changes |
| Slowing down on food | not measured |
| Forward and backward commands inhibiting each other | not measured |

Three more are for show. The throat pumps at two set rates, one on food and one off it. A small nose wobble is drawn but not simulated. And the page runs the first 8 seconds before showing you anything, because the worm starts out as a perfectly straight line, which is not a flattering look.

## 8. How real is the crawl?

No neuron or synapse here was fitted to data. Only global settings were. The first round matched published averages for worms on agar [22, 24], a clean travelling wave in the space of real worm postures [23], and getting to food.

My first version matched those averages and still looked wrong. It lunged. So I took 17 recordings of wild-type worms from the Open Worm Movement Database [24], used 11 of them to tune ten settings of the body, the muscles, the rhythm and the head script, and kept 6 aside until the end.

<figure class="pair">
<img src="../web/figures/speed.png" alt="Speed over 45 seconds for the first version, a real worm and the worm on the page">
<img src="../web/figures/scores.png" alt="Five movement measures for real worms, the worm on the page and the first version">
<figcaption><b>Figure 7. Learning not to lunge.</b> Left: forward speed over 45 seconds. My first version jerks with every bend. The real worm is smoother, and where it drops below zero it is backing up, which mine does not do. Right: five measures of steady crawling. Each circle is a real worm on food, filled if I used it for tuning and open if I kept it aside. Diamonds are nine runs of the worm on the page and squares are three runs of the first version. The shaded band is the full range of the real ones.</figcaption>
</figure>

Four of the six held-back worms were on food, like mine:

| Steady crawling, on food | 4 held-back worms | On the page | First version |
|---|---|---|---|
| Speed (body lengths/s) | 0.10 to 0.17 | 0.16 to 0.18 | 0.23 to 0.26 |
| Speed swing (share of average) | 0.43 to 0.72 | 0.66 to 0.79 | 1.22 to 1.38 |
| Jerkiness (body lengths/s²) | 0.10 to 0.15 | 0.14 to 0.17 | 0.50 to 0.53 |
| Waves per second | 0.23 to 0.32 | 0.32 to 0.35 | 0.30 to 0.33 |
| Wavelength (body lengths) | 0.58 to 0.65 | 0.62 to 0.64 | 0.87 to 0.89 |

(Speed swing is the spread of speed within 6 seconds, divided by the middle speed.) The worm on the page sits at the lively end of the real range, and slightly past it in places. Its neck bends less than a real one and the rear half of its body bends more. The two held-back worms that were off food moved faster, at 0.22 and 0.29. The tuning leaned toward worms on food, which were 8 of the 11.

<figure class="pair">
<img src="../web/figures/kymo-real.png" alt="Real worm: bend along the body over 15 seconds, stripes running from head to tail">
<img src="../web/figures/kymo-mine.png" alt="The worm on the page: the same picture, with more regular stripes">
<figcaption><b>Figure 8. The two worms of Figure 1, unrolled.</b> Read these like Figure 5. Both worms send bends from head to tail at about the same slope, which is the speed of the wave. The real one is messier, especially at the ends.</figcaption>
</figure>

With its moods switched on and measured over 16 random starts of two minutes, pauses included, the worm averages 0.12 body lengths per second, 0.32 waves per second and a wavelength of 0.59.

The temperature script holds up as well. In three set-ups of eight starts each, every worm settled within 1 °C of its target.

<figure class="one">
<img src="../web/figures/heat.png" alt="Temperature at the worm over 200 seconds for eight starts, with steering on and off">
<figcaption><b>Figure 9. Finding the right temperature.</b> Eight starts at 20 °C, each looking for 22 °C (dashed). With the formula, all of them find it and circle around it. Without it they drift, and across all three set-ups 4 of 24 ended up within a degree by luck.</figcaption>
</figure>

## 9. What doesn't work

**It cannot back up.** Real worms on food back up 1 to 5 times a minute. Mine did not do it once in 32 minutes by the page's own meter. The stricter tool I used on the recordings found one brief backward slide in 45 minutes. The usual trigger is a neuron called AVA. Touching the head leaves AVA at rest in 24 out of 24 starts. Pushing current straight into AVA switched it on in 1 of 24, and the worm carried on forward anyway.

**I did have one that could.** An earlier version backed up when its head was touched, using a switch that applied the motor circuit in reverse, and it passed 11 of the 14 experiments below. However, it moved wrong. Its body curled into a loop on one side and then snapped over to the other. Speed, rhythm and wavelength all looked fine, so my measurements missed it completely. Watching it for a few seconds did not. I kept the worm that moves like a worm and gave up the higher score.

**Six out of fourteen.** I tested the worm on 14 published experiments of the form "if you fire or remove this neuron, what does the worm do?" It passes 6. This score is worse than it sounds. Five of those ask the worm *not* to back up, which it achieves by never backing up. The sixth passes because of the mood script, not the wiring. Therefore none of the six is evidence that the circuit works. All fourteen are in Appendix A.

**Some of my own tests fail**, and I left them failing instead of loosening them. The first version crawls at 0.292 waves per second where I had asked for 0.30. Firing AVA should raise its voltage by at least 8 mV and raises it by about 5. Three more checks fail on the worm on the page because it now has moods: it notices food being dropped, it covers 0.98 body lengths where I asked for 1, and a different step size makes it pause at different times.

## 10. Does it need a brain?

To find out what the neurons cost, I wrote a second worm with none. A wave runs down the body, drag turns it into crawling, and timers decide when it stops or backs up. I tuned it to the same 11 recordings.

| Steady crawling, middle values | Real, tuned to | Real, held back | 302 neurons | No neurons |
|---|---|---|---|---|
| Speed (body lengths/s) | 0.20 | 0.16 | 0.16 | 0.21 |
| Waves per second | 0.36 | 0.32 | 0.33 | 0.41 |
| Wavelength (body lengths) | 0.63 | 0.63 | 0.63 | 0.64 |
| Speed swing | 0.47 | 0.52 | 0.72 | 0.59 |
| Backs up, per minute | 4.2 | 4.7 | 0 | 4.4 |
| Computing time per second of worm | | | 42 ms | 0.022 ms |

The brainless worm takes about 1,900 times less computing and does about as well. Mine is closer to the held-back recordings on speed and rhythm, and the simple one is closer on smoothness and on backing up. (The held-back recordings had been opened once already by then, so this is not a fresh test.)

If the goal were to animate a worm, we should clearly throw the neurons out. But the brainless worm has nothing to ask. You cannot silence one of its neurons, or find out that its head was secretly in charge of its direction. A model that is wrong in places you can point to is more useful than a cartoon that is right.

## 11. What I would do next

1. **Find out why the head decides the direction** (Section 7.1). It is the most surprising result here, and it has no explanation yet.
2. **Fit the signs and strengths to recordings of real brains.** Whole-brain imaging in crawling worms exists [19], and it could settle both the assumed signs and the part of the network that is stuck on.
3. **Make it back up through its own wiring,** without a switch.
4. **Predict its path.** Because a given seed always gives the same worm, we can run a copy ahead of the live one, draw where it is going, and see how quickly the forecast goes wrong.

## Appendix A. The fourteen experiments

Each experiment fires or removes named neurons and asks whether the simulated worm reacts in the direction real worms are reported to. The checks were frozen before the crawl was tuned and have not been edited.

<details><summary>The full table, the method and the genotypes</summary>

**How it is run.** `cargo run -p bench --release --features page -- literature` runs the worm the page shows (without `--features page` it runs the first version, which scores 5 of 14). The code is `bench/src/literature.rs`.

- *Worm.* Default settings and background noise, 0.1 ms steps (the page uses 0.25 ms), an empty plate. The smooth crawl is on from the start and the moods of Section 7.3 from 8 s. Everything in Section 7 is on, though food and temperature steering have nothing to act on.
- *Trial.* 25 s to settle, then 10 s. Three random starts. At least two must match. There are no other statistics.
- *Fire.* 100 pA into each named neuron for 0.4 s at the start of the trial. *Remove*: silenced from time zero. *Touch the head*: 100 pA into ALML, ALMR and AVM for 0.4 s.
- *"Backs up"* means either the reversal counter goes up, or the worm slides back by more than 0.1 body lengths over any 3 s. The counter uses the speed over the last 10 s and needs it below $-0.08$ BL/s, so on its own it would miss a short back-up. The 3 s rule is there to catch those.
- *Experiment 14* compares the distance covered in 10 s with the same start left intact, and needs less than 60 per cent of it.

The numbers are the lowest net forward movement in any 3 s, in body lengths, for the three starts. No start had a reversal.

| # | Question | What is done | Real worm | Measured | Result |
|---|---|---|---|---|---|
| 1 | Does firing AVA, the main "back up" neuron, reverse it? | fire AVAL, AVAR | backs up | .16 / .21 / .20 | fail |
| 2 | Does firing its helper AVD reverse it? | fire AVDL, AVDR | backs up | .16 / .21 / .20 | fail |
| 3 | Does firing its helper AVE reverse it? | fire AVEL, AVER | backs up | .16 / .21 / .17 | fail |
| 4 | Does a harm signal (ASH) reverse it? | fire ASHL, ASHR | backs up | .16 / .21 / .20 | fail |
| 5 | Does front touch (ALM) reverse it? | fire ALML, ALMR | backs up | .16 / .21 / .20 | fail |
| 6 | Does front touch (AVM) reverse it? | fire AVM | backs up | .16 / .21 / .20 | fail |
| 7 | Does firing RIM reverse it? | fire RIML, RIMR | backs up | .16 / .21 / .19 | fail |
| 8 | Does firing AVB, the "go forward" neuron, avoid a reversal? | fire AVBL, AVBR | does not | .05 / .10 / .09 | pass, for free |
| 9 | Does firing PVC, its helper, avoid a reversal? | fire PVCL, PVCR | does not | .15 / .21 / .20 | pass, for free |
| 10 | Does tail touch (PLM) avoid a reversal? | fire PLML, PLMR | does not | .15 / .21 / .20 | pass, for free |
| 11 | Without AVA, does a head touch stop reversing it? | remove AVAL, AVAR, then touch the head | does not | .22 / .33 / .21 | pass, for free |
| 12 | Without the front touch cells, is the reflex gone? | remove ALML, ALMR, AVM, then touch the head | does not | .23 / .33 / .14 | pass, for free |
| 13 | Without the tail touch cells, does a head touch still reverse it? | remove PLML, PLMR, then touch the head | backs up | .08 / .33 / .20 | fail |
| 14 | Does removing AVB slow it down? | remove AVBL, AVBR | crawls worse | 0.08 / 0.07 / 0.09 of normal distance | pass, through my script |

**Why these passes are weak.** Experiments 8 to 12 ask the worm not to back up, and it never does. Experiments 11 and 12 also have no intact worm to compare with. I ran one: with nothing removed, a head touch reverses it in 0 of 3 starts, so removing cells cannot be what stops it. Experiment 14 passes because the mood script reads the worm's pace from AVB's voltage. With the script off, removing AVB makes it go about 13 per cent further, and the experiment fails.

**What the real experiments were.** The simulation has no genotype: it uses one wiring map for every experiment. The real worms did have one, and it often differs from what the check assumes. Paper details were looked up through PubMed.

| # | Closest real experiment found | Strain and genotype |
|---|---|---|
| 1 | firing AVA with light gives reversals [31, 32] | AML17 `wtfIs2[Prig-3::Chrimson::SL2::mCherry]` [31]; ZX1023 `lin-15(n765ts); lite-1(ce314); zxIs30[pflp-18::loxP::LacZ::STOP::loxP::ChR2::mCherry::SL2::GFP; pgpa-14::Cre; lin-15+]` [32] |
| 2 | lighting the head fires AVA, AVD and AVB together and gives a reversal [33]; no AVD-only firing found | `pglr-1::ChR2`, strain name not in the main text |
| 3 | firing AVE gives reversals [31] | `Popt-3::Chrimson`, strain name not provided |
| 4 | 35 and 24 per cent reversed [32]; not ASH alone | ZX1021 `lin-15(n765ts); lite-1(ce314); zxEx705[posm-10::loxP::LacZ::STOP::loxP::ChR2::mCherry::SL2::GFP; pgpa-11::Cre; lin-15+]`; ZX1085 `lin-15(n765ts); lite-1(ce314); zxEx711[posm-10::loxP::LacZ::STOP::loxP::ChR2::mCherry::SL2::GFP; pnhr-79::Cre; lin-15+]` [32] |
| 5, 6 | ALM and AVM fired together, 15 worms, reversal [33] | AQ2334 `lite-1(ce314); ljIs123[pmec-4::ChR2(codon optimized); Punc-122::rfp]` (genotype from [32]) |
| 7 | firing RIM gives reversals [31]; see below | QW910 `zfIs9[Ptdc-1::ChR2::GFP, lin-15+]; lite-1(ce314)X` |
| 8 | no direct match in a plain background found | not found |
| 9 | tail lit, 24 worms, small speed-up [33]; other *glr-1* cells not excluded | `pglr-1::ChR2`, strain name not in the main text |
| 10 | tail lit, 13 worms, speed-up [33] | AQ2334, as in 5 and 6 |
| 11 | AVA killed by laser in young larvae: no long reversals, but short ones remained [12] | not named for that test |
| 12, 13, 14 | Chalfie & Sulston 1981 [34], Chalfie 1985 [35], not read in full | not confirmed |

**Problems with the sources.** Experiments 1 to 10 fire neurons, but the paper most of them cite, Chalfie 1985 [35], describes killing them, so the light-activation papers above are the better source. Experiment 7 was recorded with Gray 2005 [12] and Piggott 2011 [36], which is a mistake: both found that killing RIM *increases* reversals, and Piggott found that silencing RIM triggers them. Kumar 2023 [31] does support what the check expects. RIM's role is disputed. Experiment 11's "cannot back up" fits killing AVA and AVD together better than killing AVA alone. I left the checks as they are and corrected the sources here.

</details>

## Appendix B. Every number

<details><summary>All settings, and what changed from the first version</summary>

| Setting | First version | On the page |
|---|---|---|
| Time a crawl-sized bend takes to follow the muscles, $\tau_\ell$ | no drag on bending | 360 ms |
| Muscle time constant $\tau_m$ | 181 ms | 355 ms |
| Muscle gain $\gamma$, head to tail | 1.6 throughout | 2.65 to 4.84 |
| Passes of $[1\ 2\ 1]/4$ smoothing along the body | 1 | 4 |
| Adaptation time of the motor neurons $\tau_a$ | 3027 ms | 1781 ms |
| Strength of the bend sense | 1.49 | 0.88 |
| Head script: size | 0.8 | 0.88 |
| Head script: wavelength | 0.65 | 0.53 |
| Head script: smoothing of $\dot x$ | 40 ms | 100 ms |

Tail gain and head gain count as two settings, which makes ten. The rest is shared by both versions:

| Setting | Value |
|---|---|
| Capacitance $C$; leak $g_L$, $E_L$ | 1.5 pF; 0.1 nS, $-60$ mV |
| Voltage limits | $-90$ to $+50$ mV |
| Synapse time constant $\tau_s$ | 10 ms |
| Gap and chemical scales $\alpha_g$, $\alpha_c$ | 0.0566, 0.0774 nS per unit weight |
| Synapses onto neurons that drive no muscle | $\times$ 0.601 |
| Rhythm: push $g_p$, tiredness $g_a$ | 0.755, 1.15 nS |
| Mutual inhibition of command neurons | $\times$ 80 |
| AVA's own push, tiredness, time | 40 nS, 8 nS, 5000 ms |
| Steady push into AVB | 0.529 pA |
| Touch current | 100 pA |
| Noise size, memory | 2 pA, 100 ms |
| Largest joint angle; joint time $\tau_b$ | 0.4 rad; 30 ms |
| Sideways to lengthways drag $K_N/K_T$ | 40 |
| Running average of each bend | up to 40 s |

In Eq. 8, $\phi^{*}_j=0.4\tanh(\kappa_jL/0.4)$, where $\kappa_j$ is the average of the two neighbouring $\kappa^{*}_k$ and $L=1/24$ is one link, and $B=K_N/(\tau_\ell\,q^4L)$ with $q=2\pi/0.65$. In Eq. 9, $D_k=L(K_T\,\hat t_k\hat t_k^{\top}+K_N\,\hat n_k\hat n_k^{\top})$ for a link pointing along $\hat t_k$. In Eq. 4, $a_{\mathrm{rest}}$ is the activation at $-60$ mV. All 23 joints and the motion of the whole body are solved together, once per millisecond.

A lawn of food lasts 45 s of continuous eating. While eating, the bends shrink by about 43 per cent and the throat pumps at about 3.5 Hz instead of 0.7, which is the right order of magnitude for real worms [21].

**The recordings** are from the Open Worm Movement Database (Schafer lab, CC BY 4.0) [24], listed by their Zenodo numbers. On food, fitted: [1023623](https://zenodo.org/records/1023623), [1025188](https://zenodo.org/records/1025188), [1006494](https://zenodo.org/records/1006494), [1030371](https://zenodo.org/records/1030371), [1006562](https://zenodo.org/records/1006562), [1007295](https://zenodo.org/records/1007295), [1023415](https://zenodo.org/records/1023415), [1027934](https://zenodo.org/records/1027934). On food, held back: [1022696](https://zenodo.org/records/1022696), [1031222](https://zenodo.org/records/1031222), [1028417](https://zenodo.org/records/1028417), [1031256](https://zenodo.org/records/1031256). Off food, fitted: [1033115](https://zenodo.org/records/1033115), [1033297](https://zenodo.org/records/1033297), [1033285](https://zenodo.org/records/1033285). Off food, held back: [1033289](https://zenodo.org/records/1033289), [1033189](https://zenodo.org/records/1033189). One of the tuning set, 1023623, has no stretch of crawling steady enough to appear in Figure 7.

Fourteen global settings came from an evolution strategy, first for the crawl and then again for touch. I combined the two results by eye, for how natural the worm looked. The ten above came from a short random search on the 11 recordings.

</details>

## Appendix C. How it is drawn

<details><summary>The microscope, the bite marks and the glowing neurons</summary>

**The worm.** A smooth curve [18] runs through the 24 links and a little past each end, and a shader paints the outline and the organs over it: the mouth, the two bulbs of the throat, the dark grainy gut and the gonads. The colours were matched to real footage of worms on agar.

**Eating.** The mouth opens and shuts with the pumping phase $p$, and each open moment thins the food $F$ around the mouth at $r_m$:

$$
\begin{gathered}
\begin{aligned}g(p)=\min\Big(1,\;&e^{-((p-0.12)/0.07)^2}\\&+0.35\,e^{-((p-0.28)/0.14)^2}\Big)\end{aligned}\\[5pt]
F\leftarrow F\,\exp\!\Big(-2.7\,g(p)\,\Delta p\;h\Big)\\[5pt]
h=e^{-\lvert r-r_m\rvert^2/0.029^2}
\end{gathered}
\tag{14}
$$

The path is only a picture. The simulation keeps a single number, how much food is left.

**Lights out.** Each neuron glows by how far its activation rises above its own recent average $\bar a_i$, which is close to how calcium imaging is usually shown:

$$
\begin{gathered}
\mathrm{glow}_i=\mathrm{clip}\big(2.2\,(a_i-\bar a_i),\,0,\,1\big)\\[5pt]
\tau\,\dot{\bar a}_i=a_i-\bar a_i,\quad \tau=2\ \mathrm{s}
\end{gathered}
\tag{15}
$$

This is also why the neurons that are stuck on look dark. Blue cells sense, yellow ones are in between, and pink ones move the worm. Each cell sits at its published place in the body.

**The neuron viewer** shows 4,684 connections: 1,080 gap junctions and 3,604 chemical ones, leaving out 34 cells that connect to themselves. The wires are real. The speed of the pulses is for show, and the 3D body stretches the crowded head and fattens the worm so that you can see anything at all. *Fire it* pushes 100 pA into a cell for 0.4 s and *Silence it* switches the cell off, both in the running simulation.

</details>

## Appendix D. Speed and step size

<details><summary>How fast it runs, and how big a step it can take</summary>

| Step | Waves per second | Speed (body lengths/s) | Wavelength | Fastest, times real time |
|---|---|---|---|---|
| 0.10 ms | 0.327 | 0.146 | 0.55 | 20 |
| 0.25 ms | 0.327 | 0.146 | 0.55 | 48 |
| 0.50 ms | 0.326 | 0.146 | 0.55 | 87 |

(No moods and no noise, one start. The last column is native code on one thread, measured on the first version. The one on the page is about 8 per cent slower.)

At 0.1 ms, WebAssembly takes about 134,000 steps per second against 200,000 for native code. Each step is about 5,800 multiply-adds plus an exponential for every neuron. Plain JavaScript would also have kept up: WebAssembly ran the neuron step about 1.5 times faster, but JavaScript still managed 23 times real time. (Timings are from my home PC, an Intel Core Ultra 7 265KF, 25 to 27 December 2026.)

**How the page measures itself.** Waves per second comes from the middle of the body crossing zero bend. Speed is the distance the body's centre moves along the direction of the head over 10 s. Wavelength comes from the delay between two segments four apart. A reversal is any time that speed falls below $-0.08$ body lengths per second. The recordings in Section 8 were measured with a different tool, on steady crawling only, so its numbers are slightly higher.

`cargo run -p bench --release --features page -- paper out/` re-runs the numbers and curves behind the figures.

</details>

## References

1. Cook, S. J. *et al.* Whole-animal connectomes of both *Caenorhabditis elegans* sexes. *Nature* **571**, 63-71 (2019).
2. Szigeti, B. *et al.* OpenWorm: an open-science approach to modeling *Caenorhabditis elegans*. *Front. Comput. Neurosci.* **8**, 137 (2014).
3. Wen, Q. *et al.* Proprioceptive coupling within motor neurons drives *C. elegans* forward locomotion. *Neuron* **76**, 750-761 (2012).
4. Fouad, A. D. *et al.* Distributed rhythm generators underlie *Caenorhabditis elegans* forward locomotion. *eLife* **7**, e29913 (2018).
5. Gray, J. & Lissmann, H. W. The locomotion of nematodes. *J. Exp. Biol.* **41**, 135-154 (1964).
6. Gray, J. & Hancock, G. J. The propulsion of sea-urchin spermatozoa. *J. Exp. Biol.* **32**, 802-814 (1955).
7. Boyle, J. H., Berri, S. & Cohen, N. Gait modulation in *C. elegans*: an integrated neuromechanical model. *Front. Comput. Neurosci.* **6**, 10 (2012).
8. Gjorgjieva, J., Biron, D. & Haspel, G. Neurobiology of *Caenorhabditis elegans* locomotion: where do we stand? *BioScience* **64**, 476-486 (2014).
9. Goodman, M. B. *et al.* Active currents regulate sensitivity and dynamic range in *C. elegans* neurons. *Neuron* **20**, 763-772 (1998).
10. Gendrel, M. *et al.* A cellular and regulatory map of the GABAergic nervous system of *C. elegans*. *eLife* **5**, e17686 (2016).
11. Yeon, J. *et al.* A sensory-motor neuron type mediates proprioceptive coordination of steering in *C. elegans* via two TRPC channels. *PLoS Biol.* **16**, e2004929 (2018).
12. Gray, J. M., Hill, J. J. & Bargmann, C. I. A circuit for navigation in *Caenorhabditis elegans*. *Proc. Natl Acad. Sci. USA* **102**, 3184-3191 (2005).
13. Mori, I. & Ohshima, Y. Neural regulation of thermotaxis in *Caenorhabditis elegans*. *Nature* **376**, 344-348 (1995).
14. Ikeda, M. *et al.* Context-dependent operation of neural circuits underlies a navigation behavior in *Caenorhabditis elegans*. *Proc. Natl Acad. Sci. USA* **117**, 6178-6188 (2020).
15. Flavell, S. W. *et al.* Serotonin and the neuropeptide PDF initiate and extend opposing behavioral states in *C. elegans*. *Cell* **154**, 1023-1035 (2013).
16. Kunert, J., Shlizerman, E. & Kutz, J. N. Low-dimensional functionality of complex network dynamics: neurosensory integration in the *Caenorhabditis elegans* connectome. *Phys. Rev. E* **89**, 052805 (2014).
17. Uhlenbeck, G. E. & Ornstein, L. S. On the theory of the Brownian motion. *Phys. Rev.* **36**, 823-841 (1930).
18. Catmull, E. & Rom, R. A class of local interpolating splines. In *Computer Aided Geometric Design* (eds Barnhill, R. E. & Riesenfeld, R. F.) 317-326 (Academic Press, 1974).
19. Kato, S. *et al.* Global brain dynamics embed the motor command sequence of *Caenorhabditis elegans*. *Cell* **163**, 656-669 (2015).
20. Hedgecock, E. M. & Russell, R. L. Normal and mutant thermotaxis in the nematode *Caenorhabditis elegans*. *Proc. Natl Acad. Sci. USA* **72**, 4061-4065 (1975).
21. Avery, L. & Horvitz, H. R. Effects of starvation and neuroactive drugs on feeding in *Caenorhabditis elegans*. *J. Exp. Zool.* **253**, 263-270 (1990).
22. Fang-Yen, C. *et al.* Biomechanical analysis of gait adaptation in the nematode *Caenorhabditis elegans*. *Proc. Natl Acad. Sci. USA* **107**, 20323-20328 (2010).
23. Stephens, G. J., Johnson-Kerner, B., Bialek, W. & Ryu, W. S. Dimensionality and dynamics in the behavior of *C. elegans*. *PLoS Comput. Biol.* **4**, e1000028 (2008). Basis file: github.com/ljschumacher/eigenworms.
24. Yemini, E., Jucikas, T., Grundy, L. J., Brown, A. E. X. & Schafer, W. R. A database of *Caenorhabditis elegans* behavioral phenotypes. *Nat. Methods* **10**, 877-879 (2013).
25. Xu, T. *et al.* Descending pathway facilitates undulatory wave propagation in *Caenorhabditis elegans* through gap junctions. *Proc. Natl Acad. Sci. USA* **115**, E4493-E4502 (2018).
26. Gao, S. *et al.* Excitatory motor neurons are local oscillators for backward locomotion. *eLife* **7**, e29915 (2018).
27. Meng, J. *et al.* A tonically active master neuron modulates mutually exclusive motor states at two timescales. *Sci. Adv.* **10**, eadk0002 (2024).
28. Wicks, S. R., Roehrig, C. J. & Rankin, C. H. A dynamic network simulation of the nematode tap withdrawal circuit: predictions concerning synaptic function using behavioral criteria. *J. Neurosci.* **16**, 4017-4031 (1996).
29. Ohkubo, J., Yoshida, K., Iino, Y. & Masuda, N. Long-tail behavior in locomotion of *Caenorhabditis elegans*. *J. Theor. Biol.* **267**, 213-222 (2010).
30. Li, P. *et al.* Multi-timescale motor circuit dynamics underlie adaptive and efficient exploratory behavior. *Curr. Biol.* **36**, 2990-3004 (2026).
31. Kumar, S., Sharma, A. K., Tran, A., Liu, M. & Leifer, A. M. Inhibitory feedback from the motor circuit gates mechanosensory processing in *Caenorhabditis elegans*. *PLoS Biol.* **21**, e3002280 (2023). https://doi.org/10.1371/journal.pbio.3002280
32. Schmitt, C. *et al.* Specific expression of channelrhodopsin-2 in single neurons of *Caenorhabditis elegans*. *PLoS One* **7**, e43164 (2012). https://doi.org/10.1371/journal.pone.0043164
33. Stirman, J. N. *et al.* Real-time multimodal optical control of neurons and muscles in freely behaving *Caenorhabditis elegans*. *Nat. Methods* **8**, 153-158 (2011). https://pmc.ncbi.nlm.nih.gov/articles/PMC3189501/
34. Chalfie, M. & Sulston, J. Developmental genetics of the mechanosensory neurons of *Caenorhabditis elegans*. *Dev. Biol.* **82**, 358-370 (1981). https://doi.org/10.1016/0012-1606(81)90459-0
35. Chalfie, M. *et al.* The neural circuit for touch sensitivity in *Caenorhabditis elegans*. *J. Neurosci.* **5**, 956-964 (1985). https://doi.org/10.1523/JNEUROSCI.05-04-00956.1985
36. Piggott, B. J., Liu, J., Feng, Z., Wescott, S. A. & Xu, X. Z. S. The neural circuits and synaptic mechanisms underlying motor initiation in *C. elegans*. *Cell* **147**, 922-933 (2011). https://doi.org/10.1016/j.cell.2011.08.053
