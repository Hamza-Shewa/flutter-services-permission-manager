class FaqLink extends StatelessWidget {
  const FaqLink({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/faq'), child: const Text('FAQ'));
}
