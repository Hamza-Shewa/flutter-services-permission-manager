// No page builds this widget: its navigation has no known source screen, but it is still navigation.
class SignUpButton extends StatelessWidget {
  const SignUpButton({super.key});

  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/signup'), child: const Text('Sign up'));
}

class TermsBanner extends StatefulWidget {
  const TermsBanner({super.key});
  @override
  State<TermsBanner> createState() => _TermsBannerState();
}

class _TermsBannerState extends State<TermsBanner> {
  @override
  void initState() {
    super.initState();
    context.go('/terms');
  }

  @override
  Widget build(BuildContext context) => Container();
}
