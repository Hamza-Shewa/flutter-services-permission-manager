import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/a', builder: (c, s) => const PageA()),
  GoRoute(path: '/b', builder: (c, s) => const PageB()),
  GoRoute(path: '/x', builder: (c, s) => const PageX()),
  GoRoute(path: '/help', builder: (c, s) => const HelpPage()),
  GoRoute(path: '/one', builder: (c, s) => const PageOne()),
  GoRoute(path: '/two', builder: (c, s) => const PageTwo()),
  GoRoute(path: '/three', builder: (c, s) => const PageThree()),
  GoRoute(path: '/four', builder: (c, s) => const PageFour()),
  GoRoute(path: '/five', builder: (c, s) => const PageFive()),
  GoRoute(path: '/six', builder: (c, s) => const PageSix()),
  GoRoute(path: '/seven', builder: (c, s) => const PageSeven()),
  GoRoute(path: '/eight', builder: (c, s) => const PageEight()),
]);

// Built by PageA directly and by PageB through a wrapper: both screens show it.
class PromoCard extends StatelessWidget {
  const PromoCard({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/x'), child: const Text('Promo'));
}

class PromoSection extends StatelessWidget {
  const PromoSection({super.key});
  @override
  Widget build(BuildContext context) => const Padding(padding: EdgeInsets.zero, child: PromoCard());
}

class PageA extends StatelessWidget {
  const PageA({super.key});
  @override
  Widget build(BuildContext context) => const PromoCard();
}

class PageB extends StatelessWidget {
  const PageB({super.key});
  @override
  Widget build(BuildContext context) => const PromoSection();
}

class PageX extends StatelessWidget {
  const PageX({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class HelpPage extends StatelessWidget {
  const HelpPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

// The skeleton every numbered page is built in: its help button is on all of them, not on one.
class PageSkeleton extends StatelessWidget {
  const PageSkeleton({super.key});
  @override
  Widget build(BuildContext context) => const HelpButton();
}

class HelpButton extends StatelessWidget {
  const HelpButton({super.key});
  @override
  Widget build(BuildContext context) => IconButton(onPressed: () => context.push('/help'), icon: const Icon(Icons.help));
}

class PageOne extends StatelessWidget {
  const PageOne({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageTwo extends StatelessWidget {
  const PageTwo({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageThree extends StatelessWidget {
  const PageThree({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageFour extends StatelessWidget {
  const PageFour({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageFive extends StatelessWidget {
  const PageFive({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageSix extends StatelessWidget {
  const PageSix({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageSeven extends StatelessWidget {
  const PageSeven({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}

class PageEight extends StatelessWidget {
  const PageEight({super.key});
  @override
  Widget build(BuildContext context) => const PageSkeleton();
}
