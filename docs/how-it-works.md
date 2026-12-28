# A 302-neuron worm brain, running in your browser: how it works

> Okay, the pitch: I took the real wiring diagram of the *C. elegans* hermaphrodite nervous system [1], all 302 neurons, and wired it up as a simulation that drives a little 2D body crawling around on an agar plate. Neurons are graded-potential conductance models stepped at 0.25 ms (0.1 ms is the reference) with an exponential-Euler scheme that cannot blow up. Motor neurons push 48 muscle groups, the body is 24 rigid links dragged through goo (resistive-force theory), and proprioception closes the loop. On a clean plate it averages about 0.12 body lengths per second, pauses included, and bends about 0.31 times a second, with a head-to-tail wave about 0.6 body lengths long (real worms on agar: about 0.14, 0.30 and 0.65 [22, 24]). Its crawl was tuned to recordings of real worms (Section 5.4). **Some of what you see is helped along by hand.** The swing of the head, finding food, finding a preferred temperature and slowing down on food are imposed by formula. Section 5.2 lists those and every smaller nudge. And one big thing is missing: this worm never backs up, not even when its head is touched. I'll be upfront about what's fitted, what's assumed, and where it's flat-out wrong.

## 1. Introduction

Here's the catch with a connectome: it tells you *who talks to whom* and basically nothing else. No signs, no strengths, no intrinsic dynamics [1, 2]. So to get a worm out of a wiring diagram you need three more things: a neuron model, a body that turns neural activity into motion, and sensory loops that close the circuit [2, 7, 8]. This page walks through each one, shows the equations the code actually runs, and flags every place where I cheated. Every number below is either a constant in the source, a value in `core/data/tuned.json`, or something a test in `core/tests/` or `web/test/` checks.

<figure>
<svg viewBox="0 0 760 250" role="img" aria-label="Block diagram of the simulation loop">
<defs><marker id="ah" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#333"/></marker></defs>
<g font-family="Georgia,serif" font-size="13" fill="#1b1b1f" text-anchor="middle">
<rect x="10" y="20" width="130" height="62" rx="4" fill="#f3efe6" stroke="#333"/><text x="75" y="46">Connectome</text><text x="75" y="64" font-size="11">W, G, signs, NMJ</text>
<rect x="190" y="20" width="150" height="62" rx="4" fill="#f3efe6" stroke="#333"/><text x="265" y="46">302 neurons</text><text x="265" y="64" font-size="11">Eqs. 1-5, dt = 0.25 ms</text>
<rect x="390" y="20" width="150" height="62" rx="4" fill="#f3efe6" stroke="#333"/><text x="465" y="46">Muscles</text><text x="465" y="64" font-size="11">24 x (dorsal, ventral), Eq. 6</text>
<rect x="590" y="20" width="160" height="62" rx="4" fill="#f3efe6" stroke="#333"/><text x="670" y="46">Body (24 links)</text><text x="670" y="64" font-size="11">Eqs. 7-9, 1 ms</text>
<rect x="190" y="160" width="150" height="62" rx="4" fill="#ede6d6" stroke="#333"/><text x="265" y="186">Sensory input</text><text x="265" y="204" font-size="11">touch, food, temperature</text>
<rect x="590" y="160" width="160" height="62" rx="4" fill="#ede6d6" stroke="#333"/><text x="670" y="186">Plate</text><text x="670" y="204" font-size="11">food, temperature field</text>
</g>
<g stroke="#333" stroke-width="1.4" fill="none" marker-end="url(#ah)">
<path d="M140,51 H188"/><path d="M340,51 H388"/><path d="M540,51 H588"/>
<path d="M670,82 V158"/><path d="M590,191 H342"/><path d="M265,158 V84"/>
<path d="M640,84 C640,125 300,125 290,84" stroke-dasharray="5 4"/>
</g>
<text x="470" y="120" font-family="Georgia,serif" font-size="11" fill="#555" text-anchor="middle">proprioception, Eq. 10</text>
</svg>
<figcaption><b>Figure 1.</b> The whole loop. Wiring sets the network, motor-neuron voltage becomes muscle activation and body curvature, the body moves on a plate that has food and temperature on it, and sensory neurons plus proprioception feed back into the network.</figcaption>
</figure>

## 2. Data

The wiring is the whole-animal hermaphrodite connectome from Cook et al. [1], pulled from the OpenWorm ConnectomeToolbox edge list. `tools/build_connectome.py` crunches it into the arrays below. Chemical weights are synapse counts divided by $w_0 = 10$, and gap junctions get symmetrised by averaging both directions.

| Quantity | Symbol | Value |
|---|---|---|
| Neurons | $N$ | 302 |
| Directed chemical connections | $\lvert W\rvert$ | 3,638 |
| Gap-junction pairs | $\lvert G\rvert$ | 1,080 |
| Neuromuscular junctions (neuron to segment-side) | | 690 |
| Body-wall muscle segments | $K$ | 24, each dorsal and ventral |

The body-wall muscles (dBWM and vBWM 1 to 24, left and right) are folded into $K = 24$ segments with one dorsal and one ventral group each, so 48 muscle groups. Cell-body coordinates come from the OpenWorm NeuroML cell files, and only the drawing uses them. That published worm is bent, so `tools/build_positions.py` straightens it first: it finds the middle line between the back and belly nerve cords and measures each cell along and across it.

**Signs are assumed, not measured.** The data gives structure, not polarity. So every neuron is excitatory except a documented GABAergic set (DD, VD, RME, AVL, DVB, RIS) [10]. Real synapses also use glutamate receptors of both signs plus neuropeptides, and none of that is in the data. That makes 276 neurons excitatory by assumption and 26 inhibitory by evidence, and the assumption is certainly wrong for some of the 276. The only other signs I set by hand are between the command neurons (Section 3.3) and from the touch cells (Section 5). Two groups of strengths are also changed by hand or by a fit instead of following the synapse counts: those command connections, and the gap junctions from the front touch cells to AVD, which are set to 26 times their wired strength.

## 3. Neuron model

Worm neurons mostly do graded potentials instead of all-or-none spikes [9], which is great for us: each neuron is just one leaky compartment, as in earlier models of the whole network [16].

$$
\begin{aligned}
C\,\frac{dV_i}{dt} \;=\;& -g_L\,(V_i-E_L)\;-\;\alpha_g \sum_{j} G_{ij}\,(V_i-V_j)\\
&-\;\alpha_c \sum_{j} W_{ij}\, s_j\,(V_i-E_j)\;+\;I^{\mathrm{ext}}_i \;+\;\eta_i
\end{aligned}
\tag{1}
$$

$G_{ij}$ are gap-junction weights, $W_{ij}$ chemical weights, $s_j$ is the synaptic gate of presynaptic neuron $j$, and the reversal potential $E_j$ is $E_{\mathrm{exc}}$ or $E_{\mathrm{inh}}$ depending on the sign of $j$. The gate chases a sigmoid of the presynaptic voltage:

$$
a_j=\sigma\!\left(\frac{V_j-V_{1/2}}{\Delta V}\right),\qquad
\tau_s\,\frac{ds_j}{dt}=a_j-s_j,\qquad
\sigma(x)=\frac{1}{1+e^{-x}} .
\tag{2}
$$

| Parameter | Symbol | Value |
|---|---|---|
| Membrane capacitance | $C$ | 1.5 pF |
| Leak conductance, reversal | $g_L,\;E_L$ | 0.1 nS, $-60$ mV ($\tau_m = 15$ ms) |
| Excitatory, inhibitory reversal | $E_{\mathrm{exc}},\;E_{\mathrm{inh}}$ | 0 mV, $-80$ mV |
| Gate half-activation, width | $V_{1/2},\;\Delta V$ | $-40$ mV, 6 mV |
| Gate time constant | $\tau_s$ | 10 ms |
| Gap and chemical scales | $\alpha_g,\;\alpha_c$ | 0.0566, 0.0774 nS per unit weight (fitted) |
| Voltage bounds | | $-90$ to $+50$ mV |

**Two synapse strengths, not one.** Synapses onto neurons that drive no muscle are 0.601 times as strong per count as synapses onto motor neurons. That number is left over from my attempts to make touch work (Section 7).

**Lots of neurons are maxed out.** With one fixed $V_{1/2}$ for everyone and mostly excitatory wiring, about 126 of the 302 neurons sit above 90 per cent activation the whole time, and only about 77 swing by more than 20 per cent (one start, 30 s). A neuron that is always on passes along no signal. I tried giving each neuron its own operating point, which fixes that, but every version I found crawled worse (Section 7). The switch is still in the code (`homeo`), off.

### 3.1 Intrinsic oscillators

Pure feed-forward wiring doesn't make a rhythm, and the connectome has no obvious head pattern generator. The motor neurons themselves can oscillate though [4, 26]. So the A- and B-type motor neurons (DA, DB, VA, VB) get two extra conductances: a regenerative plateau toward $E_{\mathrm{exc}}$ and a slow adaptation toward $E_{\mathrm{inh}}$.

$$
\begin{aligned}
&-\,g_p\,a_i\,(V_i-E_{\mathrm{exc}})\;-\;g_a\,m_i\,(V_i-E_{\mathrm{inh}}),\\
&\tau_a\,\frac{dm_i}{dt}=\max\!\left(0,\frac{a_i-a_{\mathrm{rest}}}{1-a_{\mathrm{rest}}}\right)-m_i ,
\end{aligned}
\tag{3}
$$

with $a_{\mathrm{rest}}=\sigma\big((E_L-V_{1/2})/\Delta V\big)$. Together that's a relaxation oscillator: the plateau kicks the neuron on, the adaptation slowly talks it back down. It's a modelling choice backed by experiment, and it means the gait rhythm is partly intrinsic, not purely emergent from the wiring. AVA has the same pair of currents with its own values, but in this version nothing turns AVA on.

### 3.2 Exponential-Euler integration

Over one step $\Delta t$, freeze the gates and the neighbours' voltages. Eq. 1 is then linear in $V_i$ with total conductance $g_i$ and an equilibrium $V_i^{\infty}$ (the conductance-weighted mean of the reversal potentials plus injected current over $g_i$), and the exact solution is

$$
V_i(t+\Delta t)\;=\;V_i^{\infty}+\big(V_i(t)-V_i^{\infty}\big)\,e^{-g_i\Delta t/C}.
\tag{4}
$$

Since $0<e^{-g_i\Delta t/C}\le 1$, the update is a convex combination of the old voltage and $V_i^{\infty}$, so it's stable for any step size and any gain. Accuracy, not stability, is what limits $\Delta t$. The browser runs 0.25 ms by default and 0.5 ms above 10 times speed. I checked that against the 0.1 ms reference: the crawl on the page changes by less than 1 per cent at either step (Section 11), and `core/tests/step_size.rs` guards it. A test also checks the model stays sane at small steps and under $\pm 8$ pA of drive.

### 3.3 Command circuit and noise

The forward command neurons (AVB, PVC) and the backward ones (AVA, AVD) are made mutually inhibitory by replacing the weight and sign on the edges between them with $\kappa_{\mathrm{cmd}}$ times the original weight, inhibitory, so the worm mostly sits in one locomotion state at a time. This is imposed, not data, and it is cruder than the real thing: the real relationship is not simple mutual inhibition [27]. Spontaneous activity comes from seeded Ornstein-Uhlenbeck currents [17] injected into AVA, AVB, RIM and AWC, updated with the exact discretisation:

$$
\eta(t+\Delta t)\;=\;e^{-\Delta t/\tau_\eta}\,\eta(t)\;+\;\sigma_\eta\sqrt{1-e^{-2\Delta t/\tau_\eta}}\;\xi,\qquad \xi\sim\mathcal N(0,1),\quad \tau_\eta=100\ \mathrm{ms}.
\tag{5}
$$

Same seed, same run, every time.

## 4. Body and muscles

This section describes the body as I first built it. The worm on the page uses the same parts, but it bends against the drag of the agar and has ten re-fitted numbers. Section 5.4 lists what changed.

**Muscles.** Motor-neuron activation drives muscle group $p$ through the neuromuscular junctions $w_{np}$, with $\epsilon_n=-1$ for GABAergic neurons and $+1$ otherwise:

$$
\tau_m\,\frac{dm_p}{dt}\;=\;\sum_{n}\epsilon_n\,w_{np}\,\big(a_n-a_{\mathrm{rest}}\big)\;-\;m_p ,\qquad \tau_m=181\ \mathrm{ms}.
\tag{6}
$$

**Curvature target.** Let $d_k=m_{2k}-m_{2k+1}$ be dorsal minus ventral activation of segment $k$. Three tweaks sit between that and the body, each there for a reason I can point to.

1. *Neighbour smoothing.* Body-wall muscles are gap-junction coupled to their neighbours, so I smooth $d$ along the body with a $[1\ 2\ 1]/4$ kernel to get $\bar d_k$.
2. *Adaptation.* In this network the head and neck motor neurons park on a saturated plateau, so those segments held a constant bend and the worm leaned to one side like it was permanently looking over its shoulder. Real muscle and proprioceptive signalling adapts, so I subtract each segment's running mean $\hat d_k$ (a running average of its whole history, capped at a 40 s window so steering that lasts a few seconds still gets through): $\tilde d_k=\bar d_k-\hat d_k$.
3. *The head's swing is a formula.* The head and neck motor neurons are among the maxed-out ones, so on their own they barely move the head. The first nine segments therefore follow the wave at segment 9, extended forward at the real wavelength (0.65 BL) and rhythm (0.3 Hz), at 0.8 of its size, on top of whatever their own muscles do.

The curvature target is then

$$
\kappa^{*}_k \;=\; \gamma\; b_k\; \tilde d_k,\qquad b_k = 1+0.3\,e^{-k/3},\qquad \gamma = 1.6 .
\tag{7}
$$

**Joint dynamics.** The body is $N_s=24$ rigid links of length $L=1/24$ body lengths (BL). Joint $j$ relaxes toward a saturating target, so length is conserved exactly:

$$
\kappa_j=\tfrac12\big(\kappa^*_j+\kappa^*_{j+1}\big),\qquad
\phi^{*}_j=\phi_{\max}\tanh\!\Big(\frac{\kappa_j L}{\phi_{\max}}\Big),\qquad
\phi_j(t+\Delta t)=\phi^{*}_j+\big(\phi_j-\phi^{*}_j\big)e^{-\Delta t/\tau_b},
\tag{8}
$$

with $\phi_{\max}=0.4$ rad and $\tau_b=30$ ms.

**Resistive-force theory.** On agar a thin body feels a drag $K_N$ perpendicular to its axis that is way bigger than the tangential $K_T$ [5, 6], and I use $K_N/K_T=40$. That ratio is the "gummy agar" part: a point on the worm much prefers to slide along its own track than sideways, so the body follows the path its head lays down. (I tried adding stiction on top. In an overdamped model a uniform drag scale cancels out of the force balance, so it did exactly nothing, and I took it out.) For link $k$ with unit tangent $\hat t_k$ and normal $\hat n_k$, the drag matrix is $D_k=L\,(K_T\,\hat t_k\hat t_k^{\!\top}+K_N\,\hat n_k\hat n_k^{\!\top})$. No inertia, so net force and torque vanish. Writing the rigid motion as $q=(V_x,V_y,\omega)$ about the head link and $J_k=\hat z\times(r_k-r_0)$, that's one $3\times3$ linear solve per step:

$$
\underbrace{\sum_k
\begin{pmatrix} D_k & D_kJ_k\\ J_k^{\!\top}D_k & J_k^{\!\top}D_kJ_k+\tfrac{1}{12}K_N L^3\end{pmatrix}}_{A}\,q \;=\; -\sum_k \begin{pmatrix} D_k\,u_k\\ J_k^{\!\top}D_k\,u_k+\tfrac{1}{12}K_N L^3\,\dot\psi_k\end{pmatrix},
\tag{9}
$$

where $u_k$ is the velocity of link $k$ from joint motion alone and $\dot\psi_k$ its angular rate. A travelling curvature wave therefore pushes the worm the opposite way, same as a real one.

## 5. Sensing and the sensorimotor loop

**Proprioception.** Motor neurons sense body curvature [3], including some in the head [11]. A B-type neuron on segment $k$ senses the curvature $\lambda$ segments in front of it, an A-type the one $\lambda$ segments behind, and the signed value goes in as current, with $\varsigma_i=\pm1$ marking its dorsal or ventral side:

$$
I^{\mathrm{prop}}_i \;=\; g_{\mathrm{prop}}\;\varsigma_i\;\kappa\big(k_i\mp\lambda\big),\qquad g_{\mathrm{prop}}=1.49,\ \lambda= 0.499 .
\tag{10}
$$

Both this feedback and the motor neurons' own rhythm (Eq. 3) matter. Without the feedback the regular wave breaks up into small irregular bends. Without the rhythm the worm locks into one bend and goes nowhere. But I had one thing wrong in an earlier version of this page: sensing *ahead* is not what makes the wave run head to tail. Set the sensing distance $\lambda$ to zero and it still does, so in this model the direction comes from the rest of the circuit. In real worms, gap junctions carrying the forward command also help the wave along [25]. (One run each, 40 s.)

**Touch.** The code can push current into the anterior touch neurons (ALML, ALMR, AVM) or the posterior ones (PLML, PLMR), but in this version the signal dies before it can turn AVA on, so there is no touch button on the page. That is in spite of a boost: the gap junctions from ALM and AVM to AVD are set to 26 times their wired strength, a number fitted while I was trying to make touch work. It is still in the settings. I also assume the chemical synapses from touch cells onto the *opposing* command neurons are inhibitory. The connectome does not give those signs, and earlier modellers of this circuit also had to predict them from behaviour [28].

**Chemotaxis.** A food patch at $r_f$ gives concentration $c=\exp(-\lVert r_{\mathrm{head}}-r_f\rVert/\ell)$ with $\ell=3$ BL. Its rate of change at the head, low-passed at 300 ms to $\dot c_f$, drives the chemosensory neurons [12]:

$$
I_{\mathrm{ASEL}}=+g_c\,\dot c_f,\qquad I_{\mathrm{ASER}}=-g_c\,\dot c_f,\qquad I_{\mathrm{AWA}}=+g_c\,\dot c_f,\qquad g_c=4.86 .
\tag{11}
$$

**Honest note.** This signal is real, but I could not show that it steers the worm. Against a food-blind twin with the same start, following food through the wiring alone was not distinguishable from chance. What gets the worm to the food is a steering shortcut: the neck is bent by $-60$ times the relative difference in food concentration between the two sides of the nose, fading over the first few segments like Eq. 14.

**Eating.** The worm eats while its head tip is inside the lawn core (0.32 BL) and it isn't backing away, and one lawn lasts 45 s of continuous feeding. On screen the worm leaves a soft-edged path through the food (Section 10). The path is drawn by the page: the simulation itself only keeps one number, how much of the whole lawn is left, and when that runs out the food disappears and the chemotaxis signal goes with it. While it feeds, the pharynx pumps at about 3.5 Hz, versus about 0.7 Hz off food, which matches the order of magnitude seen in real worms [21]. Both pumping rates are set by hand; no neuron drives them.

### 5.1 Thermotaxis

*C. elegans* remembers the temperature it was raised at, $T_c$. It climbs a gradient when it's colder than $T_c$, heads down when it's warmer, and tracks the isotherm near $T_c$ [13, 20]. The thermosensory neuron AFD is the receptor, and steering is weathervane-style, a slow curving of the path from head-swing asymmetry [14]. The plate carries a linear field $T(x,y)=T_0+g_x x+g_y y$, default 1 °C per BL. The model has three parts.

*Seeking sign.* Whether warming is attractive depends on how far the head temperature $T$ is from $T_c$:

$$
\sigma_T \;=\; -\tanh\!\Big(\frac{T-T_c}{\Delta_T}\Big),\qquad \Delta_T=1.5\ ^\circ\mathrm{C},
\tag{12}
$$

so $\sigma_T=+1$ when colder (seek warmth), $-1$ when warmer (seek cold), and $0$ at $T_c$.

*Bilateral sensing.* The left and right AFD endings sit $\pm\delta$ ($\delta=0.02$ BL) either side of the head tip, along the left normal $\hat n$ of the body axis (measured from segment 12 to the tip, because the nose itself swings too much to be a stable reference). Their temperature difference is the lateral gradient the head sees:

$$
G_\perp \;=\; \frac{T(r_h+\delta\hat n)-T(r_h-\delta\hat n)}{2\delta}\;=\;\nabla T\cdot\hat n ,
\tag{13}
$$

and each AFD gets a current proportional to its local deviation from the head-centre temperature, times $\sigma_T$.

*Steering.* The neck curvature drive gets a bias that fades over the first few segments:

$$
\kappa^{*}_k \;\mathrel{+}=\; \beta\,\sigma_T\,G_\perp\,e^{-k/2.5},\qquad \beta=-20 .
\tag{14}
$$

**Honest note.** Injecting AFD current alone changed nothing in earlier versions, so the steering bias in Eq. 14 goes straight onto the neck, and its sign was set by trial. Real thermotaxis also needs a cultivation memory stored in AFD. Here that memory is the single number $T_c$. With the steering on, eight out of eight starts settled within 1 °C of $T_c$ in each of three set-ups, about 0.4 °C off on average. With it off, the average miss was 3.7 to 6.8 °C.

### 5.2 Everything I imposed by hand

These parts are formulas, not wiring. The big ones come first. Most of those have a switch in the code, so I could measure what happens without them.

| Shortcut | What is imposed | With it off |
|---|---|---|
| Head swing | the first nine segments follow the wave behind them (Section 4) | it still crawls, but the head hardly swings |
| Food steering | the neck bends toward the side with more food smell | food reached in 3 of 12 starts instead of 12 of 12 |
| Temperature steering | the neck bends toward the preferred temperature (Eq. 14) | misses by 3.7 to 6.8 °C instead of about 0.4 °C |
| Slowing on food | bends are 85 per cent smaller while the head is in the lawn | not measured |
| One direction at a time | forward and backward command neurons inhibit each other (Section 3.3) | not measured |

The smaller nudges:

- **Built-in rhythm.** The A- and B-type motor neurons are given their own oscillation (Section 3.1). Without it the worm locks into one bend.
- **Lean removed.** Each segment's average bend is subtracted (Section 4). Without that, the worm leaned to one side.
- **Bigger head bends.** The drive to the first segments is scaled up by as much as 30 per cent (Eq. 7).
- **A constant push forward.** AVB gets a steady 0.529 pA. In a 40 s test, turning it off changed nothing.
- **Hand-set signs and boosted touch wiring.** Touch cells inhibit the opposite command neurons, and the ALM and AVM contacts to AVD are 26 times stronger than wired (Section 5).
- **AVA's own plateau.** AVA has extra currents meant to hold a reversal (Section 3.1). Nothing turns it on here.
- **Pumping.** The pharynx runs on two set rates, one on food and one off it.
- **A nose wobble that is only drawn.** It is not in the simulation (Section 10).
- **A hidden start.** The worm begins as a stiff straight line and drifts very slightly backward while its wave builds up. The page runs the first 8 simulated seconds before it shows anything, so you never see that.

There is also a switch that applies the motor circuit back to front while AVA is active, which makes the worm back up. In this version AVA never turns on, so the flip never happens.

### 5.3 What it does next

The plain crawl is as regular as a metronome. A small hand-written layer (`core/src/decide.rs`) sits on top of it. It switches between four states: running, lingering, stopping to look around, and turning. How long each lasts is random, with a few long ones, and the same seed always gives the same worm. Opening the page with `?deciding=0&smooth=0` turns off both this layer and the smoother crawl of Section 5.4, and the worm is then number for number my first version.

**What goes through simulated neurons.** Food smell drives the ASE, AWA and AWC cells, and a change in temperature drives AFD. The layer reads the voltages of ASEL, ASER and AFD. When smell changes, the worm stops to look around. When things get worse, a run ends sooner. To change speed it injects current into AVB, the forward command pair, and the rhythm's clock follows AVB's voltage.

**What is set by hand.** The four states and their timing, the link from AVB's voltage to the pace, the irregular head sweeps, the wandering curves, the sharper turns, and turning back when it walks off food. While it eats, its bends shrink half as much as Section 5.2 says, because it also slows down. The sweeps and turns are added straight to the neck. The numbers were set by eye.

**What it imitates.** Real worms switch between long-lasting roaming and dwelling [15], turn at irregular intervals and search locally after losing food [12], curve by amounts with a long tail [29], and make fast head casts on top of the slow body bend [30]. I took these from the papers' abstracts. Real states can last minutes. Here they last seconds, so that a visitor can see them. Real worms also back up, and this one still does not.

### 5.4 A smoother crawl, fitted to real worms

My first version jerked. The front of its body snapped from one bend to the other, and each snap pushed it forward, so its speed swung between about 0.12 and 0.41 body lengths per second within every bend. Replaying the same bends with only their smooth part removes about three quarters of that swing. So the page now uses a different body: the muscles have to bend it against the drag of the agar, so a sudden change in the muscles becomes a smooth bend.

**What was fitted to recordings.** Ten numbers: how strongly the agar holds the body back, the muscles' speed, strength and smoothing, how much stronger they get toward the tail, the pace of the motor rhythm, how strongly neurons sense bending, and three for the scripted head swing. A short random search tuned them to the steady forward crawl of 11 tracked wild-type worms from the Open Worm Movement Database (Schafer lab, CC BY 4.0; records in `tools/raw/SOURCES.md`). No single neuron or synapse was fitted: movement alone cannot pin those down.

| Setting | First version | On the page |
|---|---|---|
| Time a crawl-sized bend takes to follow the muscles, $\tau_\ell$ | no drag on bending | 360 ms |
| Muscle time constant $\tau_m$ | 181 ms | 355 ms |
| Muscle gain $\gamma$ at the head end | 1.6 | 2.64 |
| Muscle gain $\gamma$ at the tail end | 1.6 | 4.83 |
| Passes of neighbour smoothing | 1 | 4 |
| Motor neurons' adaptation time $\tau_a$ | 3027 ms | 1781 ms |
| Proprioceptive gain $g_{\mathrm{prop}}$ | 1.49 | 0.88 |
| Head swing: size | 0.8 | 0.88 |
| Head swing: wavelength | 0.65 BL | 0.53 BL |
| Head swing: smoothing of the wave it follows | 40 ms | 100 ms |

**The bending equation.** Each joint is now a damped spring that pulls toward the same target $\phi^{*}_j$ as in Eq. 8, but has to drag the body behind it sideways through the agar:

$$
B\,\big(\phi^{*}_j-\phi_j\big)\;=\;B\,\tau_b\,\dot\phi_j\;+\;T_j,\qquad
B=\frac{K_N}{\tau_\ell\,q^4 L},\qquad q=\frac{2\pi}{0.65} .
\tag{8b}
$$

$T_j$ is the torque about joint $j$ from the drag on every link behind it. All 23 joints and the motion of the whole body (Eq. 9) are solved together, once per millisecond. Eq. 8b replaces the simple relaxation in Eq. 8.

**What is still set by hand.** The formula for the head swing, the food and temperature steering, the small nose wobble, and everything in Section 5.3.

**How it compares.** Six recordings were kept out of the tuning and opened once, afterwards. The table shows the middle value during steady forward crawling, on food. The simulated columns include the layer from Section 5.3, for three seeds of 5 minutes each. "Speed swing" is the spread of speed within 6 seconds divided by its middle value.

| | 4 held-back worms | Smooth | First version with 5.3 |
|---|---|---|---|
| Speed (body lengths/s) | 0.10 to 0.17 | 0.16 to 0.18 | 0.23 to 0.26 |
| Speed swing | 0.43 to 0.72 | 0.71 to 0.79 | 1.22 to 1.38 |
| Sudden speed changes (body lengths/s²) | 0.10 to 0.15 | 0.14 to 0.16 | 0.50 to 0.53 |
| Bends per second | 0.23 to 0.32 | 0.32 to 0.35 | 0.30 to 0.33 |
| Wavelength (body lengths) | 0.58 to 0.65 | 0.62 to 0.64 | 0.87 to 0.89 |

So the smooth worm sits at the lively end of the range, slightly past it on some rows. Its head bends less than a real one and its tail more. It was fitted mostly to worms on food; the two held-back worms off food were faster, 0.22 and 0.29. The four on food also backed up 3.6 to 5.3 times a minute, for about 2 seconds each time. This one still does not back up.

## 6. Parameters and fitting

This is the first round of fitting. The page's smoother crawl then rescales some of these numbers (the table in Section 5.4).

Only global numbers were fitted. No individual synapse weight is. An evolution strategy (`bench/src/tune.rs`) searched 14 of them on a log scale.

**What it was fitted to.** The targets are real worms crawling on agar: a wavelength of 0.65 body lengths and 0.30 Hz [22], and about 0.14 mm/s for a roughly 1 mm worm [24]. The score also rewarded a clean travelling wave in the space of real worm postures [23], dorsal and ventral muscles taking turns, and getting to food. So the crawl numbers in Section 7 are partly a fit, not a prediction.

**What came later.** The command and touch settings (the right-hand column from the third row down) come from a second search that tried to make head touch work. I kept the crawl from the first search and those settings from the second, and picked the combination by eye, for how natural it looked. The head swing and the steering strengths were set by hand.

| Gain | Value | Gain | Value |
|---|---|---|---|
| muscle gain $\gamma$ | 1.6 | gap scale $\alpha_g$ | 0.0566 nS |
| muscle $\tau_m$ | 181 ms | chemical scale $\alpha_c$ | 0.0774 nS |
| proprioceptive gain $g_{\mathrm{prop}}$ | 1.49 | strength onto non-motor neurons | $\times$ 0.601 |
| proprioceptive lag $\lambda$ | 0.499 segments | command to motor contacts | $\times$ 1 |
| adaptation $g_a$, $\tau_a$ | 1.15 nS, 3027 ms | command mutual weight $\kappa_{\mathrm{cmd}}$ | 80 |
| plateau $g_p$ | 0.755 nS | AVA plateau, adaptation | 40, 8 nS |
| AVB tonic drive | 0.529 pA | AVA adaptation time | 5000 ms |
| touch current | 100 pA | noise $\sigma_\eta$ | 2 pA |

Everything lives in `core/data/tuned.json`.

## 7. Results and known limitations

**The crawl.** Over 16 random starts of 120 s, with the pauses and turns of Section 5.3: 0.12 BL/s, 0.31 Hz and a wavelength of 0.58 BL by the page's own meter. Real worms do about 0.14, 0.30 and 0.65. (Section 5.4 uses a different tool, and only stretches of steady crawling, so its numbers differ.) In those 32 minutes it did not back up once. Real worms on food do that 1 to 5 times a minute.

**The score.** It passes **6 of 14** published neuron experiments (Section 7.1). Read that with care. Five pass only because the worm never backs up, and the sixth passes through the hand-written pause-and-turn layer, not the wiring. With that layer off it is 5 of 14, the same five. None of the six is evidence that the circuit works.

**The version I dropped.** I did get a worm that backs up when its head is touched, using the flip described in Section 5.2, and it passed 11 of 14. But it moved wrong: its body curled into a loop on one side and then snapped over to the other. Speed, rhythm and wavelength all looked fine, so my measurements missed it. Watching it did not. I chose the worm that moves like a worm, and gave up the reversal and the higher score.

**Known gaps.**

1. *It never reverses.* Touch, the backward command neurons, and noise all fail to turn it around.
2. *Too much of the network is maxed out* (Section 3). The proper fix is to fit the balance of excitation and inhibition to recordings, for example [19].
3. *Food and temperature seeking are steered by formula,* not by the wiring.
4. *The rhythm is partly built in* (Eq. 3), and the body has only 24 links.
5. *Two of my own checks fail,* and I left them failing instead of loosening them. Both are run on the first version. One asks for a rhythm of at least 0.30 Hz, and it does 0.292; the worm on the page passes it. The other fires AVA and asks its voltage to rise by at least 8 mV, and it rises by about 5 in both.
6. *Three more checks fail on the worm the page shows,* all because of the layer in Section 5.3. Dropping food is now something it notices, where a check says it should not be. Heading for food, it covers 0.98 BL in 12 s where a check wants 1. And with a bigger time step it pauses at different moments, so a check on step size fails. With the layer off, the steps agree within one per cent.

### 7.1 The 14 published experiments

Each experiment fires or removes named neurons and asks whether the simulated worm reacts in the direction real worms are reported to. The checks were frozen before the crawl was tuned and have not been edited.

**How it is run.** `cargo run -p bench --release --features page -- literature` runs the worm the page shows (without `--features page` it runs the first version, which scores 5 of 14). The code is `bench/src/literature.rs`.

- *Worm.* Default settings and background noise, 0.1 ms steps (the page uses 0.25 ms), an empty plate. The smooth crawl is on from the start and the layer of Section 5.3 from 8 s. All shortcuts of Section 5.2 are on, though food and temperature steering have nothing to act on.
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
| 14 | Does removing AVB slow it down? | remove AVBL, AVBR | crawls worse | 0.08 / 0.07 / 0.09 of normal distance | pass, through my layer |

**Why these passes are weak.** Experiments 8 to 12 ask the worm not to back up, and it never does. Experiments 11 and 12 also have no intact worm to compare with. I ran one: with nothing removed, a head touch reverses it in 0 of 3 starts, so removing cells cannot be what stops it. Experiment 14 passes because my layer reads the worm's pace from AVB's voltage. With the layer off, removing AVB makes it go about 13 per cent further, and the experiment fails.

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

## 8. What the code measures

- **Gait frequency**: zero crossings of mid-body curvature, re-estimated over whole periods.
- **Speed**: signed displacement of the body centre along the head direction over a 10 s window (three periods of a 0.3 Hz crawl), $v=\Delta r_c\cdot\hat u_h/\Delta t$.
- **Wavelength and direction**: phase lag between two segments four apart, wavelength $=v/f$.
- **Reversal**: $v<-0.08$ BL/s, left again above $-0.02$ BL/s, evaluated at 20 Hz after a 6 s warm-up.
- Group-mean voltages (sensory, inter, motor), AVA and AVB voltage, active-neuron count, body length, path length, distance to food, dorsal and ventral drive.
- Performance: frame time (mean, p99, max), neural steps per second, achieved speed, worker busy fraction.

## 9. Behavioural presets

These live in the code; the page has no button for them. Presets scale the baseline tuning. They're biologically motivated, not fitted: well-fed worms dwell and starved ones roam [15]. They were chosen for an earlier version of the worm, and they don't all do what their names promise. The last column is the mean of two 60 s runs each.

| Preset | Changes (relative to baseline) | What it does here |
|---|---|---|
| Baseline | none | 0.13 BL/s, 0.30 Hz |
| Well fed | muscle $\times1.15$, noise $\times0.6$, AVB drive $\times0.8$, food gain $\times0.5$, $\tau_m\times1.3$ | slightly slower, 0.11 BL/s and 0.28 Hz |
| Starved | muscle $\times0.9$, noise $\times1.6$, AVB drive $\times1.1$, food gain $\times2.5$ | slightly slower, 0.11 BL/s and 0.28 Hz |
| Excited | muscle $\times0.8$, noise $\times1.3$, AVB drive $\times1.8$, $\tau_m\times0.55$, touch $\times1.3$ | quicker bends (0.36 Hz), no faster, 0.12 BL/s |
| Exhausted | muscle $\times0.5$, noise $\times0.5$, AVB drive $\times0.45$, $\tau_m\times1.6$ | hardly moves, 0.01 BL/s |

The food gain only changes the smell signal that I could not show steers the worm (Section 5), so "starved" does not find food better. Every value is also kept inside a fixed range, which caps noise at 3 pA and touch at 60 pA.

**Fast math.** One switch swaps the exact exponential and sigmoid of Eqs. 2 and 4 for quick polynomial approximations, about 6 per cent faster in the SIMD build when I last measured. The approximation is accurate to about $10^{-7}$ and `core/tests/fastmath_speed.rs` checks that the gait matches the exact math, so it's on by default.

## 10. What you're looking at

**Microscope view (WebGL2).** The look is matched to real brightfield footage of worms on agar: a cool blue-grey field, softly mottled gel with dark debris, and a translucent grey-olive worm. Pass 1 draws the agar and the lawn as pure functions of world position, so there are no texture seams however far the worm wanders. Pass 2 draws the worm as a width-profiled triangle strip along a Catmull-Rom spline [18] through the 24 segment midpoints plus a virtual point half a segment past each end, extrapolated to second order from the end differences:

$$
x_{\mathrm{tip}} \;=\; x_0+\tfrac12\,(x_0-x_1)+\tfrac38\,(x_0-2x_1+x_2),
\tag{15}
$$

so the strip reaches the real head and tail tips and the end curvature carries on through them. The body outline is a blunt nose that opens into a slim pharyngeal region, full width through the middle, and a long whip tail, as in the footage.

**Organs and motion.** The worm shader paints what you'd see through a scope: the buccal slit and lips at the tip, the pharynx (procorpus, metacorpus bulb, isthmus and the dark terminal bulb with its grinder, about 15 per cent of the body), a dark granular intestine around a light central lumen, and gonad arms at the sides. The pharynx pumps on the same clock as the simulation's feeding state (Section 5): the bulbs swell, the grinder flashes open, and the lips part on every pump, faster inside a lawn. There's also a small, purely visual head-only wobble (two sines at 1.35 and 2.3 Hz, at most 0.016 BL) for the fast nose probing that 24 links can't show.

**The eaten path.** Food only goes where the mouth is, and only while it is open. The mouth opens and shuts with the pumping phase $p$ (0 to 1 in each pump):

$$
g(p)=\min\!\Big(1,\;e^{-((p-0.12)/0.07)^2}+0.35\,e^{-((p-0.28)/0.14)^2}\Big),
\tag{16}
$$

and each open moment thins the food left, $F$, around the mouth at $r_m$:

$$
F(r)\;\leftarrow\;F(r)\,\exp\!\Big(-2.7\,g(p)\,\Delta p\;e^{-\lvert r-r_m\rvert^2/\rho^2}\Big),\qquad \rho=0.029\ \mathrm{BL},
\tag{17}
$$

so one bite barely shows, a few in the same place clear it, and the edges fade out instead of stopping at a line. The bite size and strength were set by eye. This is only a picture: it does not change how the simulated worm smells or eats.

**Lights out.** The same live worm with its cells coloured by job: blue senses, yellow logic (interneurons), pink movement (motor neurons). A cell glows by how far its activation $a_i$ jumps above its own running average $\bar a_i$ (like $\Delta F/F$ in calcium imaging):

$$
\mathrm{glow}_i=\mathrm{clip}\big(2.2\,(a_i-\bar a_i),\,0,\,1\big),\qquad \tau\,\dot{\bar a}_i=a_i-\bar a_i,\ \ \tau=2\ \mathrm{s}.
\tag{18}
$$

The neuron viewer uses the same number. The microscope view shows only the worm, with no lit cells, because you would not see them in a real one either. Each cell is drawn at its published place in the body (Section 2), seen from the side. Two things in that are my assumptions: that the nerve cords run 86 per cent of the way out to the skin, and that the tail tip is 15 µm past the last nerve fibre.

**The camera** moves with the worm at its own smoothed speed, so it does not trail behind, and it steps back a little while there is food out so that both fit.

**The neuron viewer.** All 302 neurons and their 4,684 connections (3,604 chemical ones, leaving out cells that connect to themselves, and 1,080 gap junctions), with three ways to lay them out:

- *Flat* puts sensory, inter and motor neurons in three groups, with the best connected cells in the middle of each.
- *3D body* is the live worm in 3D. Cells keep their real order from head to tail, but I stretched the crowded head so you can tell them apart, drew the body 1.9 times fatter, and bundled the long wires along the belly, near where the real nerve cord runs. The flat simulation gives the bends; the depth comes from published cell positions.
- *Force-directed graph* is a standard way to draw a network, here in 3D: every cell pushes the others away and every connection pulls its two cells together, so strongly connected cells end up close. The throat's 20 neurons end up in a clump of their own, because in this wiring map only two gap junctions join them to the rest.

When a cell jumps, a pulse runs out along its real connections. **The wires are the real ones, but the pulse's speed is for show.** *Fire it* pushes 100 pA into that cell for 0.4 s, and *Silence it* switches the cell off, both in the running simulation. *Merge twins* draws each class of matching cells as one.

## 11. Performance

At the 0.1 ms reference step, real time is 10,000 steps per second, so the max timescale is the step rate over 10,000. Playback defaults to real time. `docs/perf.md` has the variants I tried.

| Target | Steps per second | Max timescale |
|---|---|---|
| Native | 200,000 | 20 $\times$ |
| WebAssembly scalar (Node) | 129,000 | 13 $\times$ |
| WebAssembly SIMD (Node) | 134,000 | 13 $\times$ |
| WebAssembly SIMD with fast math (Node) | 142,000 | 14 $\times$ |

(One run each on my home PC, 2026-12-25. An earlier, simpler version was 20 to 40 per cent faster; `docs/perf.md` keeps those numbers.)

**Step size.** Because the update is exponential Euler I could just try bigger steps (`bench dtstudy`). The gait barely cares, so the browser now defaults to 0.25 ms and uses 0.5 ms above 10 times speed, and the code can run up to 60 times speed.

| Step | Hz | Speed (BL/s) | Wavelength (BL) | Native max timescale |
|---|---|---|---|---|
| 0.10 ms | 0.327 | 0.146 | 0.55 | 20 $\times$ |
| 0.25 ms | 0.327 | 0.146 | 0.55 | 48 $\times$ |
| 0.50 ms | 0.326 | 0.146 | 0.55 | 87 $\times$ |

(Smooth crawl without the layer of Section 5.3 and without noise, one start, 50 s in, by the page's own meter. The last column was measured on the first version; the smooth one is about 8 per cent slower to compute. `core/tests/step_size.rs` re-checks the invariance on whatever ships. The timescale column is native single-thread.)

The step is dominated by sparse gathers (about 5,800 multiply-adds) plus a per-neuron divide and exponential. The worker caps work per frame at about 12 ms, so a slow or backgrounded tab slows the simulation down instead of freezing it or letting it burst.

### 11.1 Against a worm with no brain

To see what the neurons cost, I wrote a second worm without any: a wave runs down the body, and drag turns it into crawling. It is tuned to the same 11 recordings. Its pauses and reversals are random timers, and it has no senses, no food and no neurons to fire.

| Per simulated second, one thread | This worm | Simple worm |
|---|---|---|
| Computing time | 42 ms (24 times real time) | 0.022 ms (about 45,000 times) |
| Updates | 4,000 | 30 |
| Program size (gzipped) | 242 KB (101 KB) | 11 KB (5 KB) |
| Memory | 1.5 MB | 1.1 MB, mostly WebAssembly's default 1 MB |

| Steady crawling, middle values | Real, used for tuning | Real, held back | This worm | Simple worm |
|---|---|---|---|---|
| Speed (BL/s) | 0.20 | 0.16 | 0.16 | 0.21 |
| Bends per second | 0.36 | 0.32 | 0.31 | 0.41 |
| Wavelength (BL) | 0.63 | 0.63 | 0.63 | 0.64 |
| Speed swing | 0.47 | 0.52 | 0.77 | 0.59 |
| Backs up, per minute | 4.2 | 4.7 | 0 | 4.4 |

Most of the cost is the number of updates: 133 times as many, and each one takes about 14 times longer.

Neither wins. This worm is closer to the held-back recordings on speed and bend rate, the simple one on speed swing and backing up. The held-back recordings had already been opened once (Section 5.4), so they are not a fresh test.

**Is WebAssembly needed?** I also wrote the neuron step in plain JavaScript. WebAssembly ran it about 1.5 times faster, but the JavaScript still ran 23 times faster than real time.

(Measured on my home PC, an Intel Core Ultra 7 265KF, 2026-12-27. Both worms ran in WebAssembly in Node, this one at the page's settings and 0.25 ms step on an empty plate, without the drawing. Cost is the median of 3 rounds of 3 timings. Movement is from 3 runs of 5 minutes for this worm and 12 for the simple one, which pauses more, so its numbers are noisier. The JavaScript test covers the neuron step only.)

## 12. Implementation

- `core/src/neurons.rs` network kernel, `body.rs` physics, `world.rs` worm, sensing, feeding, thermal field and metrics, `metrics.rs` gait estimators, `fastmath.rs` optional polynomial exponential.
- `wasm/src/lib.rs` the C-ABI exports (no wasm-bindgen), `web/worker.js` the simulation worker, `web/engine.js` the live worm and `web/worm-looks.js` how it is drawn, `web/viewer.js` the neuron viewer.
- `bench/` native benchmarks, probes and the tuner, `tools/` the data builder, headless-Chrome checks, and this page's builder (`tools/build_about.mjs`, which renders the LaTeX with KaTeX at build time).

## 13. Where I want to take it

1. *Predict the worm's path.* Run the simulation ahead of the live worm and draw where it's going: forecast the track from the current neural state, show it as a fading line, and check it against what the worm actually does. Because the model is deterministic per seed, a rollout from the current state is cheap, and the error growth is a nice measure of how chaotic the gait is.
2. *Fit signs and weights to recordings.* Learn neuron polarity and synaptic gain by gradient descent through a differentiable version of the simulator, against whole-brain calcium imaging [19] and the published stimulation-response atlases. That would remove the saturation from Section 7 and replace the evolution strategy. A language model is the wrong tool for this: it would learn to imitate trajectories instead of being the connectome.
   Behavioural data can sharpen the body side too: public N2 tracking sets (the Yemini phenotype database and Tierpsy features, and the eigenworm projections of the 2017 motor-neuron ablation recordings) give the full distributions of speed, frequency, wavelength, reversal rate and posture, which I used only as point targets here.
3. *Low-dimensional dynamics.* Show live principal components of neural activity, which in the real animal trace a stereotyped manifold tied to the motor command sequence [19].
4. *Learned surrogate.* Distil the 302-neuron model into a small recurrent network for much faster playback, validated against the full model.
5. *Language-model assistant.* A tool-calling assistant that turns requests into experiments (silence a neuron, place food, set a temperature gradient, apply a preset) and explains the resulting activity using the connectome as context.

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
33. Stirman, J. N. *et al.* Real-time multimodal optical control of neurons and muscles in freely behaving *Caenorhabditis elegans*. *Nat. Methods* **8**, 153-158 (2011). https://doi.org/10.1038/nmeth.1555
34. Chalfie, M. & Sulston, J. Developmental genetics of the mechanosensory neurons of *Caenorhabditis elegans*. *Dev. Biol.* **82**, 358-370 (1981). https://doi.org/10.1016/0012-1606(81)90459-0
35. Chalfie, M. *et al.* The neural circuit for touch sensitivity in *Caenorhabditis elegans*. *J. Neurosci.* **5**, 956-964 (1985). https://doi.org/10.1523/JNEUROSCI.05-04-00956.1985
36. Piggott, B. J., Liu, J., Feng, Z., Wescott, S. A. & Xu, X. Z. S. The neural circuits and synaptic mechanisms underlying motor initiation in *C. elegans*. *Cell* **147**, 922-933 (2011). https://doi.org/10.1016/j.cell.2011.08.053
